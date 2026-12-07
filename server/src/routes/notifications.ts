import { Router } from 'express';
import { Notification } from '../models';
import { authenticate } from '../middleware/auth';
import { asyncHandler, HttpError } from '../utils/http';
import { z } from 'zod';
import { Op } from 'sequelize';
import { Role, User } from '../models';
import { requirePermission } from '../middleware/auth';
import { audit } from '../services/audit';
import { emitToUser } from '../services/realtime';
import { parse } from '../utils/http';

export const notificationsRouter = Router();
notificationsRouter.use(authenticate);

notificationsRouter.get('/', asyncHandler(async (req, res) => {
  const rows = await Notification.findAll({ where: { user_id: req.user!.user_id }, order: [['created_at', 'DESC']], limit: 100 });
  const unread = await Notification.count({ where: { user_id: req.user!.user_id, is_read: false } });
  res.json({ rows, unread });
}));
notificationsRouter.post('/:id/read', asyncHandler(async (req, res) => {
  const n: any = await Notification.findOne({ where: { notification_id: req.params.id as string, user_id: req.user!.user_id } });
  if (!n) throw new HttpError(404, 'Not found');
  await n.update({ is_read: true });
  res.json(n);
}));
notificationsRouter.post('/read-all', asyncHandler(async (req, res) => {
  await Notification.update({ is_read: true }, { where: { user_id: req.user!.user_id, is_read: false } });
  res.json({ ok: true });
}));

/* ---------- Emergency alerts & broadcasts (1.5.6, UC-22) ---------- */

const broadcastBody = z.object({
  audience: z.enum(['all', 'role', 'department']), value: z.string().max(60).optional(),
  message: z.string().trim().min(3).max(500), priority: z.enum(['emergency', 'high', 'normal']).default('high'),
  location: z.string().trim().max(120).optional(),
});
notificationsRouter.post('/broadcast', requirePermission('alerts.broadcast'), asyncHandler(async (req, res) => {
  const b = parse(broadcastBody, req.body);
  const where: any = { status: 'active' };
  const roleWhere: any = { code: { [Op.ne]: 'patient' } };
  if (b.audience === 'role') { if (!b.value) throw new HttpError(422, 'Choose a role'); roleWhere.code = b.value; }
  if (b.audience === 'department') { if (!b.value) throw new HttpError(422, 'Choose a department'); where.department_id = Number(b.value); }
  const users: any[] = await User.findAll({ where, attributes: ['user_id'], include: [{ model: Role, where: roleWhere, attributes: [] }] });
  if (!users.length) throw new HttpError(422, 'Nobody matches that audience');
  const text = `${b.priority === 'emergency' ? 'EMERGENCY: ' : ''}${b.message}${b.location ? ` — ${b.location}` : ''} (from ${req.user!.full_name})`;
  const rows: any[] = await Notification.bulkCreate(users.map((u) => ({ user_id: u.user_id, type: b.priority === 'emergency' ? 'emergency' : 'broadcast', message: text, priority: b.priority === 'normal' ? 'normal' : 'high' })), { returning: true });
  for (const n of rows) {
    emitToUser(Number(n.user_id), 'notification', n.toJSON());
    if (b.priority === 'emergency') emitToUser(Number(n.user_id), 'emergency', { notification_id: n.notification_id, message: text, at: n.created_at });
  }
  await audit(req, { action: b.priority === 'emergency' ? 'EMERGENCY_ALERT_SENT' : 'BROADCAST_SENT', entityType: 'Notification', details: { audience: b.audience, value: b.value ?? null, recipients: users.length } });
  res.status(201).json({ recipients: users.length });
}));
