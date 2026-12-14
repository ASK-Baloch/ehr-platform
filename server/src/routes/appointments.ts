import { Router, Request } from 'express';
import crypto from 'crypto';
import { Op, Transaction } from 'sequelize';
import { z } from 'zod';
import { sequelize } from '../db';
import { Appointment, DoctorAvailability, Patient, Role, User } from '../models';
import { authenticate, requirePermission } from '../middleware/auth';
import { audit } from '../services/audit';
import { isSelfPatient } from '../services/patient-access';
import { emitToRoom } from '../services/realtime';
import { getSetting } from '../services/settings';
import { asyncHandler, HttpError, parse } from '../utils/http';
import { addDays, dayBoundsUtc, localToUtc, todayLocal, utcToLocal } from '../utils/time';

export const schedulingRouter = Router();
schedulingRouter.use(authenticate);

const ACTIVE = ['scheduled', 'checked_in', 'in_progress'];
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const timeStr = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const tz = () => getSetting<string>('facility.timezone');

const canManage = (req: Request) => req.user!.permissions.has('appointments.manage');

async function assertDoctor(id: number) {
  const d: any = await User.findByPk(id, { include: [Role] });
  if (!d || d.Role.code !== 'doctor' || d.status !== 'active') throw new HttpError(400, 'Invalid doctor'); // UC-07 alt 2
  return d;
}

/** Patients may only act on their own appointments; staff need appointments.manage. */
function assertCanActFor(req: Request, patientId: number | string) {
  if (canManage(req)) return;
  if (isSelfPatient(req, patientId)) return;
  throw new HttpError(403, 'You can only manage your own appointments');
}

/* ---------- Doctor availability (F-041) ---------- */
schedulingRouter.get('/availability', asyncHandler(async (req, res) => {
  const where: any = {};
  if (req.query.doctorId) where.doctor_user_id = String(req.query.doctorId);
  const from = String(req.query.from ?? todayLocal(await tz()));
  const to = String(req.query.to ?? addDays(from, 30));
  where.available_date = { [Op.between]: [from, to] };
  res.json(await DoctorAvailability.findAll({ where, order: [['available_date', 'ASC'], ['start_time', 'ASC']],
    include: [{ model: User, as: 'doctor', attributes: ['user_id', 'full_name', 'specialty'] }] }));
}));

const availBody = z.object({
  doctor_user_id: z.coerce.number().int().optional(),
  dates: z.array(dateStr).min(1).max(120),
  start_time: timeStr, end_time: timeStr, slot_minutes: z.coerce.number().int().min(5).max(240).default(15),
}).refine((b) => b.end_time > b.start_time, { message: 'End time must be after start time', path: ['end_time'] });

schedulingRouter.post('/availability', requirePermission('availability.manage'), asyncHandler(async (req, res) => {
  const body = parse(availBody, req.body);
  const doctorId = req.user!.role === 'doctor' ? req.user!.user_id : body.doctor_user_id;
  if (!doctorId) throw new HttpError(400, 'Choose a doctor');
  if (req.user!.role === 'doctor' && body.doctor_user_id && body.doctor_user_id !== req.user!.user_id) throw new HttpError(403, 'Doctors can only set their own availability');
  await assertDoctor(doctorId);
  const created: any[] = [];
  for (const date of body.dates) {
    const overlap = await DoctorAvailability.count({ where: { doctor_user_id: doctorId, available_date: date, start_time: { [Op.lt]: body.end_time }, end_time: { [Op.gt]: body.start_time } } });
    if (overlap) throw new HttpError(409, `Availability on ${date} overlaps an existing block`);
    created.push(await DoctorAvailability.create({ doctor_user_id: doctorId, available_date: date, start_time: body.start_time, end_time: body.end_time, slot_minutes: body.slot_minutes, status: 'available' }));
  }
  await audit(req, { action: 'AVAILABILITY_CREATED', entityType: 'DoctorAvailability', details: { doctor: doctorId, dates: body.dates } });
  res.status(201).json(created);
}));

schedulingRouter.delete('/availability/:id', requirePermission('availability.manage'), asyncHandler(async (req, res) => {
  const a: any = await DoctorAvailability.findByPk(req.params.id as string);
  if (!a) throw new HttpError(404, 'Not found');
  if (req.user!.role === 'doctor' && Number(a.doctor_user_id) !== req.user!.user_id) throw new HttpError(403, 'Not your availability');
  await a.destroy();
  await audit(req, { action: 'AVAILABILITY_DELETED', entityType: 'DoctorAvailability', entityId: a.availability_id });
  res.json({ ok: true });
}));

/** Free slots for a doctor on a date, from availability minus active appointments. */
export async function freeSlots(doctorId: number | string, date: string) {
  const zone = await tz();
  const blocks: any[] = await DoctorAvailability.findAll({ where: { doctor_user_id: doctorId, available_date: date, status: 'available' }, order: [['start_time', 'ASC']] });
  const [dayStart, dayEnd] = dayBoundsUtc(date, zone);
  const booked: any[] = await Appointment.findAll({ where: { doctor_user_id: doctorId, status: { [Op.in]: ACTIVE }, is_walk_in: false, appointment_at: { [Op.gte]: dayStart, [Op.lt]: dayEnd } } });
  const taken = new Set(booked.map((b) => new Date(b.appointment_at).getTime()));
  const now = Date.now();
  const slots: { start: string; time: string; minutes: number; available: boolean }[] = [];
  for (const b of blocks) {
    let t = localToUtc(date, b.start_time.slice(0, 5), zone).getTime();
    const end = localToUtc(date, b.end_time.slice(0, 5), zone).getTime();
    for (; t + b.slot_minutes * 60_000 <= end; t += b.slot_minutes * 60_000) {
      slots.push({ start: new Date(t).toISOString(), time: utcToLocal(new Date(t), zone).time, minutes: b.slot_minutes, available: !taken.has(t) && t > now });
    }
  }
  return slots;
}

schedulingRouter.get('/slots', asyncHandler(async (req, res) => {
  const q = parse(z.object({ doctorId: z.coerce.number().int(), date: dateStr }), req.query);
  res.json(await freeSlots(q.doctorId, q.date));
}));

/* ---------- Booking (F-042, F-047, F-049, UC-07) ---------- */
/** Serialize bookings per doctor (advisory lock), then confirm the slot is inside availability and still free. */
async function bookSlot(t: Transaction, doctorId: number, at: Date) {
  await sequelize.query('SELECT pg_advisory_xact_lock(:k)', { replacements: { k: 7_000_000 + doctorId }, transaction: t });
  const zone = await tz();
  const local = utcToLocal(at, zone);
  const block: any = await DoctorAvailability.findOne({ where: { doctor_user_id: doctorId, available_date: local.date, status: 'available',
    start_time: { [Op.lte]: local.time + ':00' }, end_time: { [Op.gt]: local.time + ':00' } }, transaction: t });
  if (!block) throw new HttpError(409, `The doctor is not available at ${local.date} ${local.time}`);
  const blockStart = localToUtc(local.date, block.start_time.slice(0, 5), zone).getTime();
  if ((at.getTime() - blockStart) % (block.slot_minutes * 60_000) !== 0) throw new HttpError(400, 'Choose one of the listed time slots');
  if (at.getTime() + block.slot_minutes * 60_000 > localToUtc(local.date, block.end_time.slice(0, 5), zone).getTime()) throw new HttpError(409, 'Slot runs past the end of availability');
  const clash = await Appointment.count({ where: { doctor_user_id: doctorId, appointment_at: at, status: { [Op.in]: ACTIVE }, is_walk_in: false }, transaction: t });
  if (clash) throw new HttpError(409, `The ${local.date} ${local.time} slot is already booked`); // F-047
  return block.slot_minutes as number;
}

const bookBody = z.object({
  patient_id: z.coerce.number().int().optional(),
  doctor_user_id: z.coerce.number().int(),
  appointment_at: z.string().datetime({ offset: true }),
  reason: z.string().max(1000).optional().nullable(),
  recurrence: z.object({ frequency: z.enum(['daily', 'weekly', 'biweekly', 'monthly']), count: z.coerce.number().int().min(2).max(52) }).optional(),
});

schedulingRouter.post('/appointments', asyncHandler(async (req, res) => {
  const body = parse(bookBody, req.body);
  const patientId = body.patient_id ?? req.user!.patient_id;
  if (!patientId) throw new HttpError(400, 'Choose a patient');
  assertCanActFor(req, patientId);
  if (!(await Patient.findByPk(patientId))) throw new HttpError(400, 'Invalid patient');
  await assertDoctor(body.doctor_user_id);
  const first = new Date(body.appointment_at);
  if (first.getTime() < Date.now()) throw new HttpError(400, 'Appointment time is in the past');
  const times = [first];
  if (body.recurrence) {
    for (let i = 1; i < body.recurrence.count; i++) {
      const d = new Date(first);
      if (body.recurrence.frequency === 'daily') d.setUTCDate(d.getUTCDate() + i);
      if (body.recurrence.frequency === 'weekly') d.setUTCDate(d.getUTCDate() + 7 * i);
      if (body.recurrence.frequency === 'biweekly') d.setUTCDate(d.getUTCDate() + 14 * i);
      if (body.recurrence.frequency === 'monthly') d.setUTCMonth(d.getUTCMonth() + i);
      times.push(d);
    }
  }
  const groupId = body.recurrence ? crypto.randomUUID() : null;
  const created = await sequelize.transaction(async (t) => {
    const rows: any[] = [];
    for (const at of times) {
      const minutes = await bookSlot(t, body.doctor_user_id, at);
      rows.push(await Appointment.create({ patient_id: patientId, doctor_user_id: body.doctor_user_id, appointment_at: at, duration_minutes: minutes,
        status: 'scheduled', reason: body.reason ?? null, recurrence_group_id: groupId, created_by: req.user!.user_id }, { transaction: t }));
    }
    return rows;
  });
  for (const a of created) await audit(req, { action: 'APPOINTMENT_BOOKED', entityType: 'Appointment', entityId: a.appointment_id, patientId, details: { recurring: !!groupId } });
  emitToRoom(`user:${body.doctor_user_id}`, 'schedule:update', {});
  res.status(201).json(created.length === 1 ? created[0] : created);
}));

/* ---------- Walk-in & queue (F-044, F-045, F-050, UC-08) ---------- */
async function nextQueueNumber(t: Transaction, doctorId: number, date: string) {
  await sequelize.query('SELECT pg_advisory_xact_lock(:k)', { replacements: { k: 8_000_000 + doctorId }, transaction: t });
  const [start, end] = dayBoundsUtc(date, await tz());
  const max: number | null = await Appointment.max('queue_number', { where: { doctor_user_id: doctorId, checked_in_at: { [Op.gte]: start, [Op.lt]: end } }, transaction: t }) as any;
  return (max ?? 0) + 1;
}

async function broadcastQueue(doctorId: number | string) {
  emitToRoom(`user:${doctorId}`, 'queue:update', { doctorId });
  emitToRoom('role:receptionist', 'queue:update', { doctorId });
  emitToRoom('queue-display', 'queue:update', { doctorId });
}

schedulingRouter.post('/appointments/walk-in', requirePermission('appointments.manage'), asyncHandler(async (req, res) => {
  const body = parse(z.object({ patient_id: z.coerce.number().int(), doctor_user_id: z.coerce.number().int(), reason: z.string().max(1000).optional().nullable(), triage_priority: z.enum(['routine', 'urgent', 'emergency']).optional() }), req.body);
  if (!(await Patient.findByPk(body.patient_id))) throw new HttpError(400, 'Invalid patient');
  await assertDoctor(body.doctor_user_id);
  const today = todayLocal(await tz());
  const appt: any = await sequelize.transaction(async (t) => {
    const queue_number = await nextQueueNumber(t, body.doctor_user_id, today);
    return Appointment.create({ ...body, appointment_at: new Date(), is_walk_in: true, status: 'checked_in', checked_in_at: new Date(), queue_number, created_by: req.user!.user_id }, { transaction: t });
  });
  await audit(req, { action: 'WALK_IN_REGISTERED', entityType: 'Appointment', entityId: appt.appointment_id, patientId: body.patient_id });
  await broadcastQueue(body.doctor_user_id);
  res.status(201).json(appt);
}));

schedulingRouter.post('/appointments/:id/check-in', requirePermission('appointments.manage'), asyncHandler(async (req, res) => {
  const a: any = await Appointment.findByPk(req.params.id as string);
  if (!a) throw new HttpError(404, 'Appointment not found');
  if (a.status !== 'scheduled') throw new HttpError(409, `Cannot check in an appointment that is ${a.status}`);
  await sequelize.transaction(async (t) => {
    const queue_number = await nextQueueNumber(t, Number(a.doctor_user_id), todayLocal(await tz()));
    await a.update({ status: 'checked_in', checked_in_at: new Date(), queue_number }, { transaction: t });
  });
  await audit(req, { action: 'APPOINTMENT_CHECKED_IN', entityType: 'Appointment', entityId: a.appointment_id, patientId: a.patient_id });
  await broadcastQueue(a.doctor_user_id);
  res.json(a);
}));

/** F-050: estimated wait = consults ahead x average consult length, less time the current consult has run. */
export async function queueFor(doctorId: number | string, date: string) {
  const [start, end] = dayBoundsUtc(date, await tz());
  const avg = await getSetting<number>('appointments.avg_consult_minutes');
  const rows: any[] = await Appointment.findAll({
    where: { doctor_user_id: doctorId, status: { [Op.in]: ['checked_in', 'in_progress'] }, checked_in_at: { [Op.gte]: start, [Op.lt]: end } },
    include: [{ model: Patient, attributes: ['patient_id', 'mrn', 'full_name'] }],
    order: [['status', 'DESC'], ['is_walk_in', 'ASC'], ['appointment_at', 'ASC'], ['queue_number', 'ASC']],
  });
  // Scheduled patients are seen at their booked time; walk-ins in arrival order. in_progress sorts first ('in_progress' > 'checked_in').
  // Triage overrides arrival order: emergency, then urgent, then routine (stable sort keeps the order above within each level).
  const triageRank: Record<string, number> = { emergency: 0, urgent: 1, routine: 2 };
  rows.sort((a, b) => (a.status === 'in_progress' ? -1 : 0) - (b.status === 'in_progress' ? -1 : 0) || (triageRank[a.triage_priority] ?? 2) - (triageRank[b.triage_priority] ?? 2));
  const current = rows.find((r) => r.status === 'in_progress');
  const elapsed = current ? (Date.now() - new Date(current.updated_at).getTime()) / 60_000 : 0;
  const remainingCurrent = current ? Math.max(0, avg - elapsed) : 0;
  let ahead = 0;
  return rows.map((r) => {
    if (r.status === 'in_progress') return { ...r.toJSON(), position: 0, estimated_wait_minutes: 0 };
    const est = Math.round(remainingCurrent + ahead * avg);
    ahead += 1;
    return { ...r.toJSON(), position: ahead, estimated_wait_minutes: est };
  });
}

schedulingRouter.get('/queue', asyncHandler(async (req, res) => {
  const date = String(req.query.date ?? todayLocal(await tz()));
  if (req.query.doctorId) return res.json(await queueFor(String(req.query.doctorId), date));
  if (req.user!.role === 'patient') throw new HttpError(403, 'Not allowed');
  const doctors: any[] = await User.findAll({ where: { status: 'active' }, include: [{ model: Role, where: { code: 'doctor' }, attributes: [] }], attributes: ['user_id', 'full_name', 'specialty'] });
  const out = [];
  for (const d of doctors) out.push({ doctor: d, queue: await queueFor(d.user_id, date) });
  // Queue display shows first names + MRN suffix only (minimum necessary on a public screen).
  if (req.query.display === '1') {
    for (const o of out) o.queue = o.queue.map((q: any) => ({ queue_number: q.queue_number, status: q.status, triage_priority: q.triage_priority, position: q.position, estimated_wait_minutes: q.estimated_wait_minutes,
      label: `${String(q.Patient.full_name).split(' ')[0]} ${String(q.Patient.full_name).split(' ').slice(-1)[0][0]}. (…${String(q.Patient.mrn).slice(-3)})` })) as any;
  }
  res.json(out);
}));

/* ---------- Status changes, reschedule, cancel (F-046, UC-08) ---------- */
schedulingRouter.post('/appointments/:id/status', asyncHandler(async (req, res) => {
  const { status } = parse(z.object({ status: z.enum(['in_progress', 'completed', 'no_show']) }), req.body);
  const a: any = await Appointment.findByPk(req.params.id as string);
  if (!a) throw new HttpError(404, 'Appointment not found');
  const isOwnDoctor = req.user!.role === 'doctor' && Number(a.doctor_user_id) === req.user!.user_id;
  if (!isOwnDoctor && !canManage(req)) throw new HttpError(403, 'Not allowed');
  const allowed: Record<string, string[]> = { in_progress: ['checked_in'], completed: ['in_progress', 'checked_in'], no_show: ['scheduled', 'checked_in'] };
  if (!allowed[status].includes(a.status)) throw new HttpError(409, `Cannot change from ${a.status} to ${status}`);
  await a.update({ status });
  await audit(req, { action: `APPOINTMENT_${status.toUpperCase()}`, entityType: 'Appointment', entityId: a.appointment_id, patientId: a.patient_id });
  await broadcastQueue(a.doctor_user_id);
  res.json(a);
}));

schedulingRouter.post('/appointments/:id/reschedule', asyncHandler(async (req, res) => {
  const body = parse(z.object({ appointment_at: z.string().datetime({ offset: true }), doctor_user_id: z.coerce.number().int().optional() }), req.body);
  const a: any = await Appointment.findByPk(req.params.id as string);
  if (!a) throw new HttpError(404, 'Appointment not found');
  assertCanActFor(req, a.patient_id);
  if (a.status !== 'scheduled') throw new HttpError(409, `Only scheduled appointments can be rescheduled (this one is ${a.status})`); // UC-08 alt 2
  const at = new Date(body.appointment_at);
  if (at.getTime() < Date.now()) throw new HttpError(400, 'New time is in the past');
  const doctorId = body.doctor_user_id ?? Number(a.doctor_user_id);
  if (body.doctor_user_id) await assertDoctor(doctorId);
  const before = { at: a.appointment_at, doctor: a.doctor_user_id };
  try {
    await sequelize.transaction(async (t) => {
      await a.update({ status: 'cancelled' }, { transaction: t }); // free the old slot inside the lock window
      const minutes = await bookSlot(t, doctorId, at);
      await a.update({ appointment_at: at, doctor_user_id: doctorId, duration_minutes: minutes, status: 'scheduled', reminder_sent_at: null }, { transaction: t });
    });
  } catch (e) {
    if (e instanceof HttpError && e.status === 409) {
      // UC-08 alt 1: suggest the next free slots that day
      const suggestions = (await freeSlots(doctorId, utcToLocal(at, await tz()).date)).filter((s) => s.available).slice(0, 5);
      throw new HttpError(409, e.message, { suggestions });
    }
    throw e;
  }
  await a.reload();
  await audit(req, { action: 'APPOINTMENT_RESCHEDULED', entityType: 'Appointment', entityId: a.appointment_id, patientId: a.patient_id, details: { before } });
  res.json(a);
}));

schedulingRouter.post('/appointments/:id/cancel', asyncHandler(async (req, res) => {
  const { reason } = parse(z.object({ reason: z.string().max(500).optional() }), req.body ?? {});
  const a: any = await Appointment.findByPk(req.params.id as string);
  if (!a) throw new HttpError(404, 'Appointment not found');
  assertCanActFor(req, a.patient_id);
  if (!['scheduled', 'checked_in'].includes(a.status)) throw new HttpError(409, `Cannot cancel an appointment that is ${a.status}`);
  await a.update({ status: 'cancelled', cancelled_reason: reason ?? null });
  await audit(req, { action: 'APPOINTMENT_CANCELLED', entityType: 'Appointment', entityId: a.appointment_id, patientId: a.patient_id });
  await broadcastQueue(a.doctor_user_id);
  res.json(a);
}));

/* ---------- Listing: doctor's day (F-026), calendar, patient's own ---------- */
schedulingRouter.get('/appointments', asyncHandler(async (req, res) => {
  const zone = await tz();
  const where: any = {};
  if (req.user!.role === 'patient') where.patient_id = req.user!.patient_id ?? -1;
  else if (req.query.patientId) where.patient_id = String(req.query.patientId);
  if (req.user!.role === 'doctor' && !req.query.doctorId) where.doctor_user_id = req.user!.user_id;
  else if (req.query.doctorId) where.doctor_user_id = String(req.query.doctorId);
  if (req.user!.role !== 'patient' && !req.user!.permissions.has('patients.view')) throw new HttpError(403, 'Not allowed');
  if (req.query.date || req.query.from) {
    const from = String(req.query.from ?? req.query.date);
    const to = String(req.query.to ?? req.query.date ?? from);
    where.appointment_at = { [Op.gte]: dayBoundsUtc(from, zone)[0], [Op.lt]: dayBoundsUtc(to, zone)[1] };
  } else if (req.query.upcoming === '1') where.appointment_at = { [Op.gte]: new Date() };
  if (req.query.status) where.status = String(req.query.status);
  const rows = await Appointment.findAll({ where, order: [['appointment_at', 'ASC']], limit: 500,
    include: [{ model: Patient, attributes: ['patient_id', 'mrn', 'full_name', 'date_of_birth', 'phone'] }, { model: User, as: 'doctor', attributes: ['user_id', 'full_name', 'specialty'] }] });
  res.json(rows);
}));

/* ---------- Daily appointment report (F-048) ---------- */
schedulingRouter.get('/reports/daily', requirePermission('appointments.manage', 'reports.view'), asyncHandler(async (req, res) => {
  const zone = await tz();
  const date = String(req.query.date ?? todayLocal(zone));
  const [start, end] = dayBoundsUtc(date, zone);
  const rows: any[] = await Appointment.findAll({ where: { appointment_at: { [Op.gte]: start, [Op.lt]: end } },
    include: [{ model: Patient, attributes: ['mrn', 'full_name'] }, { model: User, as: 'doctor', attributes: ['user_id', 'full_name'] }], order: [['appointment_at', 'ASC']] });
  const byDoctor: Record<string, any> = {};
  for (const r of rows) {
    const k = r.doctor.full_name;
    byDoctor[k] ??= { doctor: k, total: 0, walk_ins: 0, scheduled: 0, checked_in: 0, in_progress: 0, completed: 0, cancelled: 0, no_show: 0 };
    byDoctor[k].total++; byDoctor[k][r.status]++; if (r.is_walk_in) byDoctor[k].walk_ins++;
  }
  if (req.query.format === 'csv') {
    const lines = ['Time,Doctor,MRN,Patient,Type,Status'];
    for (const r of rows) lines.push([utcToLocal(new Date(r.appointment_at), zone).time, r.doctor.full_name, r.Patient.mrn, r.Patient.full_name, r.is_walk_in ? 'Walk-in' : 'Scheduled', r.status].map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','));
    await audit(req, { action: 'REPORT_EXPORTED', entityType: 'Report', entityId: 'appointments-daily', details: { date } });
    return res.type('text/csv').setHeader('Content-Disposition', `attachment; filename="appointments-${date}.csv"`).send(lines.join('\n'));
  }
  res.json({ date, summary: Object.values(byDoctor), total: rows.length, rows: rows.map((r) => ({ ...r.toJSON(), local_time: utcToLocal(new Date(r.appointment_at), zone).time })) });
}));
