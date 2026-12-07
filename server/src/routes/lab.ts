import { Router, Request } from 'express';
import { Op } from 'sequelize';
import { z } from 'zod';
import PDFDocument from 'pdfkit';
import { sequelize } from '../db';
import { LabOrder, LabResult, LabTest, MedicalRecord, Notification, Patient, PatientAllergy, Role, User, Visit } from '../models';
import { authenticate, requirePermission } from '../middleware/auth';
import { audit } from '../services/audit';
import { isSelfPatient } from '../services/patient-access';
import { emitToRole, emitToUser } from '../services/realtime';
import { getSetting } from '../services/settings';
import { parseDataUrl, readFile, saveFile } from '../services/storage';
import { pdfFinish, pdfHeader, pdfKv, pdfSection, usDate } from '../services/pdf';
import { asyncHandler, HttpError, parse } from '../utils/http';

/** Laboratory: catalog, electronic orders (UC-12, F-033), result entry with critical flags (UC-13, F-034) and result trends. */
export const labRouter = Router();
labRouter.use(authenticate);

const opt = <T extends z.ZodTypeAny>(s: T) => s.optional().nullable().or(z.literal('').transform(() => null));
const canReadClinical = (req: Request, pid: number | string) => req.user!.permissions.has('patients.view_clinical') || isSelfPatient(req, pid);
const LAB_STAFF = ['lab.result', 'lab.order'] as const;

/* ---------- Catalog ---------- */
const testBody = z.object({
  test_name: z.string().trim().min(2).max(120), loinc_code: opt(z.string().regex(/^\d{1,7}-\d$/, 'LOINC codes look like 2345-7')), unit: opt(z.string().max(30)),
  reference_range: opt(z.string().max(120)), ref_low: opt(z.coerce.number()), ref_high: opt(z.coerce.number()), critical_low: opt(z.coerce.number()), critical_high: opt(z.coerce.number()),
  price: opt(z.coerce.number().min(0)), category: z.enum(['lab', 'radiology']).default('lab'),
});
labRouter.get('/tests', asyncHandler(async (req, res) => {
  const q = String(req.query.q ?? '').trim();
  const where: any = q ? { [Op.or]: [{ test_name: { [Op.iLike]: `%${q}%` } }, { loinc_code: q }] } : {};
  res.json(await LabTest.findAll({ where, order: [['category', 'ASC'], ['test_name', 'ASC']] }));
}));
labRouter.post('/tests', requirePermission('settings.manage', 'lab.result'), asyncHandler(async (req, res) => {
  const t: any = await LabTest.create(parse(testBody, req.body));
  await audit(req, { action: 'LAB_TEST_CREATED', entityType: 'LabTest', entityId: t.lab_test_id });
  res.status(201).json(t);
}));
labRouter.put('/tests/:id', requirePermission('settings.manage', 'lab.result'), asyncHandler(async (req, res) => {
  const t: any = await LabTest.findByPk(req.params.id as string);
  if (!t) throw new HttpError(404, 'Test not found');
  await t.update(parse(testBody.partial(), req.body));
  await audit(req, { action: 'LAB_TEST_UPDATED', entityType: 'LabTest', entityId: t.lab_test_id });
  res.json(t);
}));

/* ---------- Orders (UC-12) ---------- */
const ORDER_INCLUDE = () => [LabTest, { model: LabResult, include: [{ model: User, as: 'technician', attributes: ['full_name'] }] }, { model: User, as: 'doctor', attributes: ['user_id', 'full_name', 'npi'] },
  { model: Visit, attributes: ['visit_id', 'visit_type', 'ward_id', 'bed_number', 'status'], include: [{ model: MedicalRecord, attributes: ['patient_id'], include: [{ model: Patient, attributes: ['patient_id', 'mrn', 'full_name', 'date_of_birth', 'gender'] }] }] }];
const patientOf = (o: any) => o.Visit.MedicalRecord.Patient;

labRouter.post('/visits/:id/orders', requirePermission('lab.order'), asyncHandler(async (req, res) => {
  const b = parse(z.object({ lab_test_ids: z.array(z.coerce.number().int()).min(1, 'Select at least one test').max(30), priority: z.enum(['routine', 'urgent', 'stat']).default('routine'),
    instructions: opt(z.string().max(2000)), confirm_duplicate: z.boolean().default(false) }), req.body);
  const v: any = await Visit.findByPk(req.params.id as string, { include: [{ model: MedicalRecord, include: [Patient] }] });
  if (!v) throw new HttpError(404, 'Visit not found');
  if (v.status !== 'open') throw new HttpError(409, 'Lab tests can only be ordered on an open visit');
  const tests: any[] = await LabTest.findAll({ where: { lab_test_id: { [Op.in]: b.lab_test_ids } } });
  if (tests.length !== new Set(b.lab_test_ids).size) throw new HttpError(400, 'Unknown lab test'); // UC-12 alt 1
  const hours = await getSetting<number>('lab.duplicate_window_hours');
  const dups: any[] = await LabOrder.findAll({ where: { lab_test_id: { [Op.in]: b.lab_test_ids }, status: { [Op.ne]: 'cancelled' }, ordered_at: { [Op.gte]: new Date(Date.now() - hours * 3_600_000) } },
    include: [LabTest, { model: Visit, attributes: [], where: { record_id: v.record_id } }] });
  if (dups.length && !b.confirm_duplicate) // UC-12 alt 2
    throw new HttpError(409, 'Possible duplicate order', { duplicates: dups.map((d) => ({ lab_order_id: d.lab_order_id, test_name: d.LabTest.test_name, ordered_at: d.ordered_at, status: d.status })) });
  const orders: any[] = await LabOrder.bulkCreate(tests.map((t) => ({ visit_id: v.visit_id, doctor_user_id: req.user!.user_id, lab_test_id: t.lab_test_id, status: 'ordered', priority: b.priority,
    instructions: b.instructions ?? null })), { returning: true });
  for (const o of orders) await audit(req, { action: 'LAB_ORDERED', entityType: 'LabOrder', entityId: o.lab_order_id, patientId: v.MedicalRecord.patient_id });
  emitToRole('lab_technician', 'lab:new', { count: orders.length, priority: b.priority });
  if (b.priority === 'stat') {
    const role: any = await Role.findOne({ where: { code: 'lab_technician' } });
    const techs: any[] = role ? await User.findAll({ where: { role_id: role.role_id, status: 'active' } }) : [];
    for (const t of techs) {
      const n: any = await Notification.create({ user_id: t.user_id, type: 'lab_stat', priority: 'high', link: '/lab', message: `STAT lab order for ${v.MedicalRecord.Patient.full_name}: ${tests.map((x) => x.test_name).join(', ')}` });
      emitToUser(Number(t.user_id), 'notification', n.toJSON());
    }
  }
  res.status(201).json(orders);
}));

/** Lab work list: pending orders, STAT first. */
labRouter.get('/orders', requirePermission(...LAB_STAFF), asyncHandler(async (req, res) => {
  const where: any = {};
  const status = String(req.query.status ?? 'pending');
  if (status === 'pending') where.status = { [Op.in]: ['ordered', 'collected', 'in_progress'] };
  else if (status !== 'all') where.status = status;
  if (req.query.priority) where.priority = String(req.query.priority);
  if (req.user!.role === 'doctor' && req.query.mine !== '0') where.doctor_user_id = req.user!.user_id;
  const rows: any[] = await LabOrder.findAll({ where, include: ORDER_INCLUDE(), order: [['ordered_at', status === 'pending' ? 'ASC' : 'DESC']], limit: 300 });
  const rank: Record<string, number> = { stat: 0, urgent: 1, routine: 2 };
  if (status === 'pending') rows.sort((a, b) => rank[a.priority] - rank[b.priority]);
  res.json(rows);
}));

async function orderOr404(id: string) {
  const o: any = await LabOrder.findByPk(id, { include: ORDER_INCLUDE() });
  if (!o) throw new HttpError(404, 'Lab order not found');
  return o;
}
labRouter.get('/orders/:id', asyncHandler(async (req, res) => {
  const o = await orderOr404(req.params.id as string);
  const pid = patientOf(o).patient_id;
  const staff = LAB_STAFF.some((p) => req.user!.permissions.has(p));
  if (!staff && !canReadClinical(req, pid)) throw new HttpError(403, 'Not allowed');
  if (isSelfPatient(req, pid) && o.status !== 'completed') throw new HttpError(403, 'This result is not available yet'); // UC-13 alt 2
  await audit(req, { action: 'LAB_ORDER_VIEWED', entityType: 'LabOrder', entityId: o.lab_order_id, patientId: pid });
  res.json(o);
}));

/** F-033 electronic requisition (printable). */
labRouter.get('/orders/:id/requisition.pdf', requirePermission(...LAB_STAFF), asyncHandler(async (req, res) => {
  const o = await orderOr404(req.params.id as string);
  const p: any = await Patient.findByPk(patientOf(o).patient_id, { include: [PatientAllergy] });
  await audit(req, { action: 'LAB_REQUISITION_PRINTED', entityType: 'LabOrder', entityId: o.lab_order_id, patientId: p.patient_id });
  res.type('application/pdf');
  const doc = new PDFDocument({ size: 'LETTER', margin: 50, info: { Title: `Lab requisition ${o.lab_order_id}` } });
  await pdfHeader(doc, 'Laboratory Requisition');
  pdfKv(doc, [['Requisition #', `LAB-${String(o.lab_order_id).padStart(6, '0')}`], ['Priority', o.priority.toUpperCase()], ['Ordered', new Date(o.ordered_at).toLocaleString('en-US')]]);
  pdfSection(doc, 'Patient');
  pdfKv(doc, [['Name', p.full_name], ['MRN', p.mrn], ['Date of birth', usDate(p.date_of_birth)], ['Sex', p.gender],
    ['Allergies', p.PatientAllergies.map((a: any) => a.allergen).join(', ') || 'NKDA']]);
  pdfSection(doc, 'Test');
  pdfKv(doc, [['Test', o.LabTest.test_name], ['LOINC', o.LabTest.loinc_code], ['Instructions', o.instructions]]);
  pdfSection(doc, 'Ordering provider');
  pdfKv(doc, [['Name', o.doctor?.full_name], ['NPI', o.doctor?.npi]]);
  doc.moveDown(2).fontSize(8).fillColor('#666').text('Contains protected health information (PHI). Handle according to HIPAA.');
  await pdfFinish(doc, res);
}));

labRouter.post('/orders/:id/collect', requirePermission('lab.result', 'nursing.write'), asyncHandler(async (req, res) => {
  const o = await orderOr404(req.params.id as string);
  if (o.status !== 'ordered') throw new HttpError(409, `Order is already ${o.status}`);
  await o.update({ status: 'collected', collected_at: new Date() });
  await audit(req, { action: 'LAB_SPECIMEN_COLLECTED', entityType: 'LabOrder', entityId: o.lab_order_id, patientId: patientOf(o).patient_id });
  res.json(o);
}));

labRouter.post('/orders/:id/cancel', requirePermission('lab.order', 'lab.result'), asyncHandler(async (req, res) => {
  const o = await orderOr404(req.params.id as string);
  if (o.status === 'completed' || o.status === 'cancelled') throw new HttpError(409, `Order is already ${o.status}`);
  const { reason } = parse(z.object({ reason: z.string().trim().min(3).max(500) }), req.body);
  await o.update({ status: 'cancelled', cancel_reason: reason });
  await audit(req, { action: 'LAB_ORDER_CANCELLED', entityType: 'LabOrder', entityId: o.lab_order_id, patientId: patientOf(o).patient_id, details: { reason } });
  res.json(o);
}));

/** Numeric result → abnormal/critical against the catalog limits. */
export function flagResult(test: any, value: string | null | undefined) {
  const n = value != null && /^-?\d+(\.\d+)?$/.test(value.trim()) ? Number(value) : NaN;
  if (isNaN(n)) return { is_abnormal: false, is_critical: false, numeric: null as number | null };
  const num = (x: any) => (x == null ? null : Number(x));
  const [lo, hi, cl, ch] = [num(test.ref_low), num(test.ref_high), num(test.critical_low), num(test.critical_high)];
  const is_critical = (cl != null && n <= cl) || (ch != null && n >= ch);
  const is_abnormal = is_critical || (lo != null && n < lo) || (hi != null && n > hi);
  return { is_abnormal, is_critical, numeric: n };
}

/** UC-13: enter result values and/or upload a report; complete flags critical values and notifies the ordering doctor. */
labRouter.post('/orders/:id/result', requirePermission('lab.result'), asyncHandler(async (req, res) => {
  const o = await orderOr404(req.params.id as string);
  if (['completed', 'cancelled'].includes(o.status)) throw new HttpError(409, `Order is ${o.status}`);
  const b = parse(z.object({ result_value: opt(z.string().trim().max(120)), result_text: opt(z.string().max(20000)), report: opt(z.string()), complete: z.boolean().default(true),
    mark_critical: z.boolean().optional() }), req.body);
  const flags = flagResult(o.LabTest, b.result_value);
  if (b.result_value && o.LabTest.unit && flags.numeric == null) throw new HttpError(400, `Enter a number in ${o.LabTest.unit}`);
  let report_file_url = o.LabResult?.report_file_url ?? null;
  if (b.report) {
    try { const f = parseDataUrl(b.report); report_file_url = await saveFile('lab-reports', f.mime, f.buf); } catch (e: any) { throw new HttpError(400, e.message); }
  }
  const has = (b.result_value ?? o.LabResult?.result_value) || (b.result_text ?? o.LabResult?.result_text) || report_file_url;
  if (b.complete && !has) throw new HttpError(400, 'Enter a result value, text or report before completing'); // UC-13 alt 1
  const data = { result_value: b.result_value ?? o.LabResult?.result_value ?? null, result_text: b.result_text ?? o.LabResult?.result_text ?? null, report_file_url,
    is_abnormal: flags.is_abnormal, is_critical: flags.is_critical || !!b.mark_critical, technician_user_id: req.user!.user_id, completed_at: b.complete ? new Date() : null };
  const result: any = await sequelize.transaction(async (t) => {
    let r: any = o.LabResult;
    if (r) await r.update(data, { transaction: t }); else r = await LabResult.create({ ...data, lab_order_id: o.lab_order_id }, { transaction: t });
    await o.update({ status: b.complete ? 'completed' : 'in_progress' }, { transaction: t });
    return r;
  });
  const p = patientOf(o);
  if (b.complete) {
    const crit = data.is_critical;
    const n: any = await Notification.create({ user_id: o.doctor_user_id, type: crit ? 'critical_lab' : 'lab_result', priority: crit ? 'high' : 'normal', link: `/visits/${o.visit_id}`,
      message: `${crit ? 'CRITICAL ' : ''}${o.LabTest.test_name} result for ${p.full_name}: ${data.result_value ?? 'report available'}${o.LabTest.unit && data.result_value ? ' ' + o.LabTest.unit : ''}` });
    emitToUser(Number(o.doctor_user_id), 'notification', n.toJSON());
  }
  await audit(req, { action: b.complete ? 'LAB_RESULT_COMPLETED' : 'LAB_RESULT_SAVED', entityType: 'LabResult', entityId: result.lab_result_id, patientId: p.patient_id, details: { critical: data.is_critical } });
  res.json(await orderOr404(req.params.id as string));
}));

labRouter.get('/orders/:id/report', asyncHandler(async (req, res) => {
  const o = await orderOr404(req.params.id as string);
  const pid = patientOf(o).patient_id;
  if (!LAB_STAFF.some((p) => req.user!.permissions.has(p)) && !canReadClinical(req, pid)) throw new HttpError(403, 'Not allowed');
  if (isSelfPatient(req, pid) && o.status !== 'completed') throw new HttpError(403, 'Not available yet');
  if (!o.LabResult?.report_file_url) throw new HttpError(404, 'No report uploaded');
  await audit(req, { action: 'LAB_REPORT_VIEWED', entityType: 'LabResult', entityId: o.LabResult.lab_result_id, patientId: pid });
  const { mime, buf } = await readFile(o.LabResult.report_file_url);
  res.type(mime).send(buf);
}));

/** All results for a patient, with numeric series per test for trend graphs (F-034). Patients see completed results only. */
labRouter.get('/patients/:pid/results', asyncHandler(async (req, res) => {
  const p: any = await Patient.findByPk(req.params.pid as string, { include: [MedicalRecord] });
  if (!p) throw new HttpError(404, 'Patient not found');
  if (!canReadClinical(req, p.patient_id)) throw new HttpError(403, 'Not allowed');
  const where: any = isSelfPatient(req, p.patient_id) ? { status: 'completed' } : { status: { [Op.ne]: 'cancelled' } };
  const orders: any[] = await LabOrder.findAll({ where, order: [['ordered_at', 'DESC']], limit: 500,
    include: [LabTest, { model: LabResult }, { model: User, as: 'doctor', attributes: ['full_name'] }, { model: Visit, attributes: ['visit_id'], where: { record_id: p.MedicalRecord.record_id } }] });
  const trends: Record<string, { test: any; points: { at: string; value: number; abnormal: boolean; critical: boolean }[] }> = {};
  for (const o of [...orders].reverse()) {
    const v = o.LabResult?.result_value; if (o.status !== 'completed' || v == null || !/^-?\d+(\.\d+)?$/.test(v)) continue;
    const k = String(o.lab_test_id);
    (trends[k] ??= { test: { lab_test_id: o.lab_test_id, test_name: o.LabTest.test_name, unit: o.LabTest.unit, ref_low: o.LabTest.ref_low, ref_high: o.LabTest.ref_high }, points: [] })
      .points.push({ at: o.LabResult.completed_at, value: Number(v), abnormal: o.LabResult.is_abnormal, critical: o.LabResult.is_critical });
  }
  await audit(req, { action: 'LAB_RESULTS_VIEWED', entityType: 'Patient', entityId: p.patient_id, patientId: p.patient_id });
  res.json({ orders, trends: Object.values(trends) });
}));
