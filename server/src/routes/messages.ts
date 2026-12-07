import { Router } from 'express';
import crypto from 'crypto';
import { Op } from 'sequelize';
import { z } from 'zod';
import { Department, Message, Notification, Patient, Role, User } from '../models';
import { authenticate, hasPermission, requirePermission } from '../middleware/auth';
import { audit } from '../services/audit';
import { emitToUser } from '../services/realtime';
import { asyncHandler, HttpError, parse } from '../utils/http';

/** 1.5.6 Inter-department messaging: staff to staff or to a whole department, optionally about a patient. */
export const messagesRouter = Router();
messagesRouter.use(authenticate, requirePermission('messages.send'));

const SENDER = { model: User, as: 'sender', attributes: ['user_id', 'full_name', 'username'] };
const RECIPIENT = { model: User, as: 'recipient', attributes: ['user_id', 'full_name', 'username'] };
const PATIENT = { model: Patient, attributes: ['patient_id', 'full_name', 'mrn'] };

messagesRouter.get('/recipients', asyncHandler(async (req, res) => {
  const users = await User.findAll({
    where: { status: 'active', user_id: { [Op.ne]: req.user!.user_id } }, attributes: ['user_id', 'full_name', 'username', 'department_id'], order: [['full_name', 'ASC']],
    include: [{ model: Role, attributes: ['name', 'code'], where: { code: { [Op.ne]: 'patient' } } }, { model: Department, attributes: ['name'] }],
  });
  const departments = await Department.findAll({ where: { status: 'active' }, attributes: ['department_id', 'name'], order: [['name', 'ASC']] });
  res.json({ users, departments });
}));

messagesRouter.get('/', asyncHandler(async (req, res) => {
  const box = req.query.box === 'sent' ? 'sent' : 'inbox';
  const me = req.user!.user_id;
  if (box === 'inbox') {
    const where: any = { recipient_user_id: me };
    if (req.query.unread === '1') where.read_at = null;
    const rows = await Message.findAll({ where, order: [['created_at', 'DESC']], limit: 200, include: [SENDER, PATIENT, { model: Department, attributes: ['name'] }] });
    return res.json({ rows, unread: await Message.count({ where: { recipient_user_id: me, read_at: null } }) });
  }
  const all: any[] = await Message.findAll({ where: { sender_user_id: me }, order: [['created_at', 'DESC']], limit: 400, include: [RECIPIENT, PATIENT, { model: Department, attributes: ['name'] }] });
  // A department message is stored once per member: show it once in Sent, with the read count.
  const seen = new Map<string, any>();
  for (const m of all) {
    const key = m.department_id ? `${m.thread_id}:${m.department_id}:${+new Date(m.created_at)}` : `m${m.message_id}`;
    const e = seen.get(key);
    if (e) { e.recipients++; if (m.read_at) e.read++; continue; }
    seen.set(key, { ...m.toJSON(), recipients: 1, read: m.read_at ? 1 : 0 });
  }
  res.json({ rows: [...seen.values()].slice(0, 200) });
}));

messagesRouter.get('/unread-count', asyncHandler(async (req, res) => {
  res.json({ unread: await Message.count({ where: { recipient_user_id: req.user!.user_id, read_at: null } }) });
}));

messagesRouter.get('/thread/:threadId', asyncHandler(async (req, res) => {
  const me = req.user!.user_id;
  const rows: any[] = await Message.findAll({ where: { thread_id: req.params.threadId as string, [Op.or]: [{ sender_user_id: me }, { recipient_user_id: me }] }, order: [['created_at', 'ASC']], include: [SENDER, RECIPIENT, PATIENT] });
  if (!rows.length) throw new HttpError(404, 'Conversation not found');
  const seen = new Set<string>();
  res.json(rows.filter((m) => { const k = `${m.sender_user_id}:${+new Date(m.created_at)}:${m.body.length}`; if (seen.has(k)) return false; seen.add(k); return true; }));
}));

const sendBody = z.object({
  recipient_user_id: z.number().int().positive().optional(), department_id: z.number().int().positive().optional(),
  subject: z.string().trim().max(200).optional().nullable(), body: z.string().trim().min(1, 'Write a message').max(5000),
  patient_id: z.number().int().positive().optional().nullable(), priority: z.enum(['normal', 'urgent']).default('normal'),
  reply_to: z.number().int().positive().optional(),
}).refine((b) => !!b.recipient_user_id !== !!b.department_id || !!b.reply_to, { message: 'Choose one person or one department' });

messagesRouter.post('/', asyncHandler(async (req, res) => {
  const b = parse(sendBody, req.body);
  const me = req.user!.user_id;
  let threadId = crypto.randomUUID(); let subject = b.subject ?? null; let recipientId = b.recipient_user_id; let patientId = b.patient_id ?? null;
  if (b.reply_to) {
    const orig: any = await Message.findOne({ where: { message_id: b.reply_to, [Op.or]: [{ recipient_user_id: me }, { sender_user_id: me }] } });
    if (!orig) throw new HttpError(404, 'Message not found');
    threadId = orig.thread_id ?? threadId;
    subject = subject ?? (orig.subject ? (orig.subject.startsWith('Re: ') ? orig.subject : `Re: ${orig.subject}`) : null);
    recipientId = recipientId ?? (Number(orig.sender_user_id) === me ? Number(orig.recipient_user_id) : Number(orig.sender_user_id));
    patientId = patientId ?? orig.patient_id;
  }
  if (patientId) {
    if (!hasPermission(req, 'patients.view')) throw new HttpError(403, 'You cannot attach a patient to messages');
    if (!(await Patient.findByPk(patientId))) throw new HttpError(422, 'Patient not found');
  }
  let recipients: any[];
  if (b.department_id && !b.reply_to) {
    if (!(await Department.findByPk(b.department_id))) throw new HttpError(422, 'Department not found');
    recipients = await User.findAll({ where: { department_id: b.department_id, status: 'active', user_id: { [Op.ne]: me } }, attributes: ['user_id'] });
    if (!recipients.length) throw new HttpError(422, 'Nobody in that department can receive messages yet');
  } else {
    const u: any = await User.findOne({ where: { user_id: recipientId, status: 'active' }, include: [{ model: Role, where: { code: { [Op.ne]: 'patient' } } }] });
    if (!u) throw new HttpError(422, 'Recipient not found');
    recipients = [u];
  }
  // One insert, so every department copy shares the same timestamp (used to group them in Sent).
  const created: any[] = await Message.bulkCreate(recipients.map((r) => ({ sender_user_id: me, recipient_user_id: r.user_id, department_id: b.reply_to ? null : b.department_id ?? null, patient_id: patientId, subject, body: b.body, priority: b.priority, thread_id: threadId })), { returning: true });
  for (const m of created) {
    const n: any = await Notification.create({ user_id: m.recipient_user_id, type: 'message', message: `${b.priority === 'urgent' ? 'URGENT: ' : ''}Message from ${req.user!.full_name ?? 'a colleague'}${subject ? `: ${subject}` : ''}`, link: `/messages?thread=${threadId}`, priority: b.priority === 'urgent' ? 'high' : 'normal' });
    emitToUser(Number(m.recipient_user_id), 'notification', n.toJSON());
    emitToUser(Number(m.recipient_user_id), 'message', { message_id: m.message_id, thread_id: threadId });
  }
  await audit(req, { action: 'MESSAGE_SENT', entityType: 'Message', entityId: created[0].message_id, patientId, details: { recipients: recipients.length, department_id: b.department_id ?? null, priority: b.priority } });
  res.status(201).json({ thread_id: threadId, sent: created.length });
}));

messagesRouter.post('/:id/read', asyncHandler(async (req, res) => {
  const m: any = await Message.findOne({ where: { message_id: req.params.id as string, recipient_user_id: req.user!.user_id } });
  if (!m) throw new HttpError(404, 'Not found');
  if (!m.read_at) await m.update({ read_at: new Date() });
  res.json(m);
}));
messagesRouter.post('/thread/:threadId/read', asyncHandler(async (req, res) => {
  const [n] = await Message.update({ read_at: new Date() }, { where: { thread_id: req.params.threadId as string, recipient_user_id: req.user!.user_id, read_at: null } });
  res.json({ updated: n });
}));
