import { Router, Request } from 'express';
import { Op } from 'sequelize';
import { z } from 'zod';
import { sequelize } from '../db';
import {
  Appointment, CarePlan, ClinicalNote, DischargeSummary, DocumentationTemplate, Immunization, LabOrder, LabResult, LabTest, MedicalImage, MedicalRecord,
  Medicine, MedicationAdministration, Notification, Patient, PatientAllergy, PatientMedication, Prescription, PrescriptionItem, ProblemListItem, Referral,
  Role, SurgicalHistory, User, VitalSign, Visit, Ward,
} from '../models';
import { authenticate, requirePermission } from '../middleware/auth';
import { audit } from '../services/audit';
import { ageYears, calcBmi, checkPrescription, evaluateVitals } from '../services/clinical-safety';
import { isSelfPatient } from '../services/patient-access';
import { emitToUser } from '../services/realtime';
import { parseDataUrl, readFile, saveFile } from '../services/storage';
import { sha256 } from '../utils/crypto';
import { asyncHandler, HttpError, parse } from '../utils/http';
import { verifyPassword } from '../utils/password';
import { dischargeSummaryPdf, prescriptionPdf, referralLetterPdf } from '../services/clinical-pdf';
import { ICD10, CVX } from '../data/icd10';

export const clinicalRouter = Router();
clinicalRouter.use(authenticate);

const opt = <T extends z.ZodTypeAny>(s: T) => s.optional().nullable().or(z.literal('').transform(() => null));
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const CLINICAL_READ = ['patients.view_clinical'] as const;

/** Clinical data: clinicians (patients.view_clinical) or the patient themself for released items. */
function canReadClinical(req: Request, patientId: number | string) {
  return req.user!.permissions.has('patients.view_clinical') || isSelfPatient(req, patientId);
}
async function patientOr404(id: number | string) {
  const p: any = await Patient.findByPk(id, { include: [MedicalRecord] });
  if (!p) throw new HttpError(404, 'Patient not found');
  return p;
}
async function visitOr404(id: number | string) {
  const v: any = await Visit.findByPk(id, { include: [{ model: MedicalRecord, include: [Patient] }] });
  if (!v) throw new HttpError(404, 'Visit not found');
  return v;
}
const patientIdOf = (v: any) => Number(v.MedicalRecord.patient_id);
function assertOpen(v: any) {
  if (v.status !== 'open') throw new HttpError(409, 'This visit is closed. Clinical data can only be added to an open visit.'); // UC-09 alt 2
}

/* ======================= Reference: ICD-10, CVX, medicines, templates ======================= */
clinicalRouter.get('/icd10', (req, res) => {
  const q = String(req.query.q ?? '').trim().toLowerCase();
  const rows = q ? ICD10.filter(([c, d]) => c.toLowerCase().startsWith(q.replace('.', '')) || c.toLowerCase().startsWith(q) || d.toLowerCase().includes(q)) : ICD10;
  res.json(rows.slice(0, 25).map(([code, description]) => ({ code, description })));
});
clinicalRouter.get('/cvx', (_req, res) => { res.json(CVX.map(([code, name]) => ({ code, name }))); });

clinicalRouter.get('/medicines', asyncHandler(async (req, res) => {
  const q = String(req.query.q ?? '').trim();
  const where: any = { status: 'active' };
  if (q) where[Op.or] = [{ generic_name: { [Op.iLike]: `%${q}%` } }, { brand_name: { [Op.iLike]: `%${q}%` } }, { barcode: q }, { rxnorm_code: q }];
  res.json(await Medicine.findAll({ where, order: [['generic_name', 'ASC']], limit: 30 }));
}));

const templateBody = z.object({ name: z.string().trim().min(2).max(120), specialty: opt(z.string().max(100)), subjective: opt(z.string()), objective: opt(z.string()),
  assessment: opt(z.string()), plan: opt(z.string()), is_shared: z.boolean().default(true) });
clinicalRouter.get('/templates', asyncHandler(async (req, res) => {
  res.json(await DocumentationTemplate.findAll({ where: { [Op.or]: [{ is_shared: true }, { created_by: req.user!.user_id }] }, order: [['name', 'ASC']] }));
}));
clinicalRouter.post('/templates', requirePermission('notes.write'), asyncHandler(async (req, res) => {
  const t = await DocumentationTemplate.create({ ...parse(templateBody, req.body), created_by: req.user!.user_id });
  res.status(201).json(t);
}));
clinicalRouter.put('/templates/:id', requirePermission('notes.write'), asyncHandler(async (req, res) => {
  const t: any = await DocumentationTemplate.findByPk(req.params.id as string);
  if (!t) throw new HttpError(404, 'Template not found');
  if (t.created_by && Number(t.created_by) !== req.user!.user_id && !req.user!.permissions.has('settings.manage')) throw new HttpError(403, 'Only the author can edit this template');
  await t.update(parse(templateBody.partial(), req.body)); res.json(t);
}));
clinicalRouter.delete('/templates/:id', requirePermission('notes.write'), asyncHandler(async (req, res) => {
  const t: any = await DocumentationTemplate.findByPk(req.params.id as string);
  if (!t) throw new HttpError(404, 'Template not found');
  if (Number(t.created_by) !== req.user!.user_id && !req.user!.permissions.has('settings.manage')) throw new HttpError(403, 'Only the author can delete this template');
  await t.destroy(); res.json({ ok: true });
}));

/* ======================= Visits ======================= */
const VISIT_INCLUDE = () => [
  { model: MedicalRecord, include: [{ model: Patient, attributes: { exclude: ['ssn_enc'] }, include: [PatientAllergy] }] },
  { model: User, as: 'doctor', attributes: ['user_id', 'full_name', 'specialty', 'npi'] }, { model: Ward, attributes: ['ward_id', 'name'] },
  { model: VitalSign, include: [{ model: User, as: 'recorder', attributes: ['full_name'] }] },
  { model: ClinicalNote, include: [{ model: User, as: 'author', attributes: ['user_id', 'full_name'] }] },
  { model: Prescription, include: [{ model: PrescriptionItem, as: 'items', include: [Medicine] }, { model: User, as: 'doctor', attributes: ['full_name', 'npi'] }] },
  { model: LabOrder, include: [LabTest, LabResult] },
  { model: MedicalImage, attributes: { exclude: [] }, include: [{ model: User, as: 'uploader', attributes: ['full_name'] }] },
  { model: Referral, include: [{ model: User, as: 'referrer', attributes: ['full_name'] }] },
  { model: CarePlan, include: [{ model: User, as: 'author', attributes: ['full_name'] }] },
  { model: MedicationAdministration, include: [{ model: User, as: 'nurse', attributes: ['full_name'] }] },
  { model: DischargeSummary, include: [{ model: User, as: 'doctor', attributes: ['full_name'] }] },
];

/** Start an encounter (OPD), optionally from an appointment (UC-14 step 1). Starting from an appointment marks it in progress. */
clinicalRouter.post('/visits', requirePermission('notes.write', 'vitals.record'), asyncHandler(async (req, res) => {
  const body = parse(z.object({ patient_id: z.coerce.number().int(), appointment_id: opt(z.coerce.number().int()), visit_type: z.enum(['OPD', 'Emergency']).default('OPD'),
    chief_complaint: opt(z.string().max(2000)), doctor_user_id: opt(z.coerce.number().int()) }), req.body);
  const p = await patientOr404(body.patient_id);
  if (body.appointment_id) {
    const existing: any = await Visit.findOne({ where: { appointment_id: body.appointment_id } });
    if (existing) return res.json(existing); // idempotent: reopen the encounter already started
  }
  let appt: any = null;
  if (body.appointment_id) {
    appt = await Appointment.findByPk(body.appointment_id);
    if (!appt || Number(appt.patient_id) !== Number(p.patient_id)) throw new HttpError(400, 'Appointment does not belong to this patient');
  }
  const doctorId = body.doctor_user_id ?? (req.user!.role === 'doctor' ? req.user!.user_id : appt?.doctor_user_id ?? null);
  const v: any = await Visit.create({ record_id: p.MedicalRecord.record_id, appointment_id: body.appointment_id ?? null, doctor_user_id: doctorId, visit_type: body.visit_type,
    chief_complaint: body.chief_complaint ?? appt?.reason ?? null, status: 'open', admitted_at: body.visit_type === 'Emergency' ? new Date() : null });
  if (appt && ['scheduled', 'checked_in'].includes(appt.status)) await appt.update({ status: 'in_progress' });
  await audit(req, { action: 'VISIT_STARTED', entityType: 'Visit', entityId: v.visit_id, patientId: p.patient_id });
  res.status(201).json(v);
}));

clinicalRouter.get('/visits/:id', asyncHandler(async (req, res) => {
  const v: any = await Visit.findByPk(req.params.id as string, { include: VISIT_INCLUDE() });
  if (!v) throw new HttpError(404, 'Visit not found');
  const pid = patientIdOf(v);
  if (!canReadClinical(req, pid)) throw new HttpError(403, 'You do not have access to clinical records');
  await audit(req, { action: 'VISIT_VIEWED', entityType: 'Visit', entityId: v.visit_id, patientId: pid });
  const json = v.toJSON();
  if (isSelfPatient(req, pid)) {
    json.ClinicalNotes = json.ClinicalNotes.filter((n: any) => n.status === 'final');
    json.LabOrders = json.LabOrders.filter((o: any) => o.status === 'completed');
  }
  res.json(json);
}));

/** UC-14: complete the visit. Outpatient visits close; the linked appointment completes. */
clinicalRouter.post('/visits/:id/complete', requirePermission('notes.write'), asyncHandler(async (req, res) => {
  const v = await visitOr404(req.params.id as string);
  assertOpen(v);
  if (v.visit_type === 'IPD') throw new HttpError(409, 'Inpatient stays end with a discharge summary');
  const drafts = await ClinicalNote.count({ where: { visit_id: v.visit_id, status: 'draft' } });
  if (drafts) throw new HttpError(409, 'Finalize or delete draft notes before completing the visit');
  await v.update({ status: 'completed', discharged_at: v.visit_type === 'Emergency' ? new Date() : v.discharged_at });
  if (v.appointment_id) await Appointment.update({ status: 'completed' }, { where: { appointment_id: v.appointment_id, status: { [Op.in]: ['checked_in', 'in_progress'] } } });
  await audit(req, { action: 'VISIT_COMPLETED', entityType: 'Visit', entityId: v.visit_id, patientId: patientIdOf(v) });
  res.json(v);
}));

/* ======================= Vital signs (UC-09, F-051, F-052, F-037) ======================= */
const vitalsBody = z.object({
  blood_pressure: opt(z.string().regex(/^\d{2,3}\/\d{2,3}$/, 'Blood pressure as systolic/diastolic, e.g. 120/80')),
  temperature_c: opt(z.coerce.number().min(25).max(45)), temperature_f: opt(z.coerce.number().min(77).max(113)),
  pulse_bpm: opt(z.coerce.number().int().min(20).max(300)), spo2_percent: opt(z.coerce.number().int().min(50).max(100)),
  respiratory_rate: opt(z.coerce.number().int().min(4).max(80)),
  weight_kg: opt(z.coerce.number().min(0.3).max(500)), weight_lb: opt(z.coerce.number().min(0.6).max(1100)),
  height_cm: opt(z.coerce.number().min(20).max(260)), height_in: opt(z.coerce.number().min(8).max(102)),
  head_circumference_cm: opt(z.coerce.number().min(20).max(70)),
}).refine((b) => Object.values(b).some((x) => x != null), { message: 'Enter at least one measurement' });

clinicalRouter.post('/visits/:id/vitals', requirePermission('vitals.record'), asyncHandler(async (req, res) => {
  const v = await visitOr404(req.params.id as string);
  assertOpen(v);
  const b = parse(vitalsBody, req.body);
  // US units are accepted and stored in metric
  const temperature_c = b.temperature_c ?? (b.temperature_f != null ? Math.round(((b.temperature_f - 32) * 5 / 9) * 10) / 10 : null);
  const weight_kg = b.weight_kg ?? (b.weight_lb != null ? Math.round(b.weight_lb * 0.45359237 * 100) / 100 : null);
  const height_cm = b.height_cm ?? (b.height_in != null ? Math.round(b.height_in * 2.54 * 10) / 10 : null);
  const bmi = calcBmi(weight_kg, height_cm);
  const age = ageYears(v.MedicalRecord.Patient.date_of_birth);
  const data = { blood_pressure: b.blood_pressure ?? null, temperature_c, pulse_bpm: b.pulse_bpm ?? null, spo2_percent: b.spo2_percent ?? null, respiratory_rate: b.respiratory_rate ?? null,
    weight_kg, height_cm, bmi, head_circumference_cm: b.head_circumference_cm ?? null };
  const flags = evaluateVitals(data, age);
  const row: any = await VitalSign.create({ ...data, visit_id: v.visit_id, recorded_by: req.user!.user_id, abnormal_flags: flags });
  const critical = Object.entries(flags).filter(([, f]) => f.startsWith('critical'));
  if (critical.length && v.doctor_user_id) { // 1.5.6 Emergency alerts & critical value notifications
    const n: any = await Notification.create({ user_id: v.doctor_user_id, type: 'critical_vital', priority: 'high', link: `/visits/${v.visit_id}`,
      message: `Critical vital signs for ${v.MedicalRecord.Patient.full_name}: ${critical.map(([k, f]) => `${k.replace('_', ' ')} ${f.replace('critical_', '')}`).join(', ')}` });
    emitToUser(Number(v.doctor_user_id), 'notification', n.toJSON());
  }
  await audit(req, { action: 'VITALS_RECORDED', entityType: 'VitalSign', entityId: row.vital_id, patientId: patientIdOf(v), details: { abnormal: Object.keys(flags) } });
  res.status(201).json(row);
}));

/** Vitals over time for trends and pediatric growth charts (F-058). */
clinicalRouter.get('/patients/:pid/vitals', asyncHandler(async (req, res) => {
  const p = await patientOr404(req.params.pid as string);
  if (!canReadClinical(req, p.patient_id)) throw new HttpError(403, 'Not allowed');
  const rows: any[] = await VitalSign.findAll({ include: [{ model: Visit, where: { record_id: p.MedicalRecord.record_id }, attributes: [] }], order: [['created_at', 'ASC']] });
  const dob = new Date(p.date_of_birth + 'T00:00:00').getTime();
  res.json({ date_of_birth: p.date_of_birth, gender: p.gender, rows: rows.map((r) => ({ ...r.toJSON(), age_months: Math.round(((new Date(r.created_at).getTime() - dob) / (30.4375 * 86_400_000)) * 10) / 10 })) });
}));

/* ======================= SOAP notes (UC-10, F-028, F-036, F-059, F-060) ======================= */
const noteBody = z.object({
  subjective: opt(z.string().max(20000)), objective: opt(z.string().max(20000)), assessment: opt(z.string().max(20000)), plan: opt(z.string().max(20000)),
  note_type: z.enum(['SOAP', 'progress', 'nursing']).default('SOAP'), template_id: opt(z.coerce.number().int()),
  follow_up_at: opt(z.string().datetime({ offset: true }).or(dateStr)), finalize: z.boolean().default(false),
});
function assertNoteComplete(n: any) {
  if (n.note_type === 'SOAP' && (!n.subjective?.trim() || !n.assessment?.trim() || !n.plan?.trim())) throw new HttpError(400, 'A SOAP note needs Subjective, Assessment and Plan before it can be finalized'); // UC-10 alt 1
}

clinicalRouter.post('/visits/:id/notes', requirePermission('notes.write', 'nursing.write'), asyncHandler(async (req, res) => {
  const v = await visitOr404(req.params.id as string);
  assertOpen(v);
  const b = parse(noteBody, req.body);
  if (b.note_type === 'SOAP' && !req.user!.permissions.has('notes.write')) throw new HttpError(403, 'Only physicians write SOAP notes');
  const data: any = { ...b, visit_id: v.visit_id, author_user_id: req.user!.user_id, follow_up_at: b.follow_up_at ? new Date(b.follow_up_at) : null, status: 'draft' };
  delete data.finalize;
  if (b.finalize) { assertNoteComplete(data); data.status = 'final'; data.finalized_at = new Date(); }
  const n: any = await ClinicalNote.create(data);
  await audit(req, { action: b.finalize ? 'NOTE_FINALIZED' : 'NOTE_DRAFTED', entityType: 'ClinicalNote', entityId: n.note_id, patientId: patientIdOf(v) });
  res.status(201).json(n);
}));

clinicalRouter.put('/notes/:id', requirePermission('notes.write', 'nursing.write'), asyncHandler(async (req, res) => {
  const n: any = await ClinicalNote.findByPk(req.params.id as string, { include: [{ model: Visit, include: [MedicalRecord] }] });
  if (!n) throw new HttpError(404, 'Note not found');
  if (n.status === 'final') throw new HttpError(403, 'Finalized notes cannot be edited. Add an addendum instead.'); // UC-10 alt 2
  if (Number(n.author_user_id) !== req.user!.user_id) throw new HttpError(403, 'Only the author can edit a draft note');
  const b = parse(noteBody.partial(), req.body);
  const data: any = { ...b, follow_up_at: b.follow_up_at ? new Date(b.follow_up_at) : b.follow_up_at };
  delete data.finalize;
  Object.keys(data).forEach((k) => data[k] === undefined && delete data[k]);
  if (b.finalize) { assertNoteComplete({ ...n.toJSON(), ...data }); data.status = 'final'; data.finalized_at = new Date(); }
  await n.update(data);
  await audit(req, { action: b.finalize ? 'NOTE_FINALIZED' : 'NOTE_UPDATED', entityType: 'ClinicalNote', entityId: n.note_id, patientId: n.Visit.MedicalRecord.patient_id });
  res.json(n);
}));

clinicalRouter.delete('/notes/:id', requirePermission('notes.write', 'nursing.write'), asyncHandler(async (req, res) => {
  const n: any = await ClinicalNote.findByPk(req.params.id as string);
  if (!n) throw new HttpError(404, 'Note not found');
  if (n.status === 'final' || Number(n.author_user_id) !== req.user!.user_id) throw new HttpError(403, 'Only the author can delete a draft note');
  await n.destroy(); res.json({ ok: true });
}));

/** Addendum to a finalized note: the original stays unchanged (legal medical record integrity). */
clinicalRouter.post('/notes/:id/addendum', requirePermission('notes.write', 'nursing.write'), asyncHandler(async (req, res) => {
  const n: any = await ClinicalNote.findByPk(req.params.id as string, { include: [{ model: Visit, include: [MedicalRecord] }] });
  if (!n) throw new HttpError(404, 'Note not found');
  if (n.status !== 'final') throw new HttpError(400, 'Edit the draft directly');
  const { text } = parse(z.object({ text: z.string().trim().min(3).max(10000) }), req.body);
  const a: any = await ClinicalNote.create({ visit_id: n.visit_id, author_user_id: req.user!.user_id, note_type: 'addendum', addendum_of: n.note_id, plan: text, status: 'final', finalized_at: new Date() });
  await audit(req, { action: 'NOTE_ADDENDUM', entityType: 'ClinicalNote', entityId: a.note_id, patientId: n.Visit.MedicalRecord.patient_id, details: { addendum_of: n.note_id } });
  res.status(201).json(a);
}));

/** F-036: follow-ups requested in notes, for the front desk to book. */
clinicalRouter.get('/follow-ups', requirePermission('appointments.manage', 'notes.write'), asyncHandler(async (req, res) => {
  const where: any = { follow_up_at: { [Op.ne]: null }, status: 'final' };
  if (req.user!.role === 'doctor') where.author_user_id = req.user!.user_id;
  const notes: any[] = await ClinicalNote.findAll({ where, order: [['follow_up_at', 'ASC']], limit: 200,
    include: [{ model: Visit, include: [{ model: MedicalRecord, include: [{ model: Patient, attributes: ['patient_id', 'mrn', 'full_name', 'phone'] }] }] }, { model: User, as: 'author', attributes: ['user_id', 'full_name'] }] });
  const out = [];
  for (const n of notes) {
    const p = n.Visit.MedicalRecord.Patient;
    const booked = await Appointment.count({ where: { patient_id: p.patient_id, doctor_user_id: n.author_user_id, status: { [Op.in]: ['scheduled', 'checked_in', 'in_progress', 'completed'] }, appointment_at: { [Op.gt]: n.finalized_at ?? n.created_at } } });
    out.push({ note_id: n.note_id, follow_up_at: n.follow_up_at, patient: p, doctor: n.author, booked: booked > 0 });
  }
  res.json(req.query.all === '1' ? out : out.filter((o) => !o.booked));
}));

/* ======================= Prescriptions (UC-11, F-029–F-032, F-039, F-040) ======================= */
const rxItem = z.object({ medicine_id: z.coerce.number().int(), dosage: z.string().trim().min(1).max(80), frequency: z.string().trim().min(1).max(80),
  duration: opt(z.string().max(50)), instructions: opt(z.string().max(1000)), quantity: opt(z.coerce.number().int().min(1).max(10000)) });

/** F-040 / F-055: stamp the e-signature and add the items to the active medication list. */
async function applySignature(r: any, items: any[], meds: any[], doctor: any, pid: number, t: any) {
  const signedAt = new Date();
  const payload = items.map((i) => ({ medicine_id: Number(i.medicine_id), dosage: i.dosage, frequency: i.frequency, duration: i.duration ?? null, quantity: i.quantity ?? null }));
  const digest = sha256(JSON.stringify({ rx: r.prescription_id, patient: pid, items: payload, at: signedAt.toISOString(), by: doctor.user_id }));
  const signature = `Electronically signed by ${doctor.full_name}${doctor.npi ? `, NPI ${doctor.npi}` : ''} on ${signedAt.toISOString()} · ${digest.slice(0, 16)}`;
  await r.update({ e_signature: signature, signed_at: signedAt, status: 'signed' }, { transaction: t });
  for (const it of items) {
    const m = meds.find((x) => Number(x.medicine_id) === Number(it.medicine_id));
    await PatientMedication.create({ patient_id: pid, medicine_id: it.medicine_id, name: `${m.generic_name} ${m.strength ?? ''}`.trim(), dosage: it.dosage, frequency: it.frequency,
      start_date: signedAt.toISOString().slice(0, 10), status: 'active', source_prescription_item_id: it.prescription_item_id }, { transaction: t });
  }
  return signature;
}

clinicalRouter.post('/visits/:id/prescriptions/check', requirePermission('prescriptions.write', 'pharmacy.dispense'), asyncHandler(async (req, res) => {
  const v = await visitOr404(req.params.id as string);
  const { medicine_ids } = parse(z.object({ medicine_ids: z.array(z.coerce.number().int()).min(1) }), req.body);
  res.json(await checkPrescription(patientIdOf(v), medicine_ids));
}));

clinicalRouter.post('/visits/:id/prescriptions', requirePermission('prescriptions.write'), asyncHandler(async (req, res) => {
  const v = await visitOr404(req.params.id as string);
  assertOpen(v);
  const b = parse(z.object({ items: z.array(rxItem).min(1, 'Add at least one medicine').max(20), override_reason: opt(z.string().max(1000)), sign: z.boolean().default(true),
    signature_password: z.string().optional() }), req.body); // UC-11 alt 2: missing medicine/dosage blocked by validation
  const pid = patientIdOf(v);
  const meds: any[] = await Medicine.findAll({ where: { medicine_id: { [Op.in]: b.items.map((i) => i.medicine_id) } } });
  if (meds.length !== new Set(b.items.map((i) => i.medicine_id)).size) throw new HttpError(400, 'Unknown medicine');
  const warnings = await checkPrescription(pid, b.items.map((i) => i.medicine_id));
  const blocking = warnings.filter((w) => w.severity === 'critical');
  if (blocking.length && !b.override_reason) throw new HttpError(409, 'Safety warnings need review before this prescription can be saved', { warnings }); // UC-11 alt 1
  const doctor: any = await User.findByPk(req.user!.user_id);
  let signature: string | null = null;
  if (b.sign) { // F-040: e-signature requires re-authentication (21 CFR Part 11-style attestation)
    if (!b.signature_password || !(await verifyPassword(b.signature_password, doctor.password_hash))) throw new HttpError(401, 'Enter your password to sign');
  }
  const rx: any = await sequelize.transaction(async (t) => {
    const r: any = await Prescription.create({ visit_id: v.visit_id, doctor_user_id: doctor.user_id, status: b.sign ? 'signed' : 'draft', override_reason: b.override_reason ?? null }, { transaction: t });
    const items: any[] = await PrescriptionItem.bulkCreate(b.items.map((i) => ({ ...i, prescription_id: r.prescription_id })), { transaction: t, returning: true });
    if (b.sign) signature = await applySignature(r, items, meds, doctor, pid, t);
    return r;
  });
  await audit(req, { action: b.sign ? 'PRESCRIPTION_SIGNED' : 'PRESCRIPTION_DRAFTED', entityType: 'Prescription', entityId: rx.prescription_id, patientId: pid,
    details: { warnings: warnings.map((w) => w.message), override_reason: b.override_reason ?? null } });
  res.status(201).json({ prescription: await Prescription.findByPk(rx.prescription_id, { include: [{ model: PrescriptionItem, as: 'items', include: [Medicine] }], order: [[{ model: PrescriptionItem, as: 'items' }, 'prescription_item_id', 'ASC']] }), warnings });
}));

clinicalRouter.post('/prescriptions/:id/cancel', requirePermission('prescriptions.write'), asyncHandler(async (req, res) => {
  const rx: any = await Prescription.findByPk(req.params.id as string, { include: [{ model: PrescriptionItem, as: 'items' }, { model: Visit, include: [MedicalRecord] }] });
  if (!rx) throw new HttpError(404, 'Prescription not found');
  if (!['draft', 'signed'].includes(rx.status)) throw new HttpError(409, `Cannot cancel a ${rx.status} prescription`);
  await rx.update({ status: 'cancelled' });
  await PatientMedication.update({ status: 'discontinued', end_date: new Date().toISOString().slice(0, 10) }, { where: { source_prescription_item_id: { [Op.in]: rx.items.map((i: any) => i.prescription_item_id) } } });
  await audit(req, { action: 'PRESCRIPTION_CANCELLED', entityType: 'Prescription', entityId: rx.prescription_id, patientId: rx.Visit.MedicalRecord.patient_id });
  res.json(rx);
}));

/** Sign a draft prescription (F-040). Safety checks run again at signing. */
clinicalRouter.post('/prescriptions/:id/sign', requirePermission('prescriptions.write'), asyncHandler(async (req, res) => {
  const rx: any = await Prescription.findByPk(req.params.id as string, { include: [{ model: PrescriptionItem, as: 'items' }, { model: Visit, include: [MedicalRecord] }] });
  if (!rx) throw new HttpError(404, 'Prescription not found');
  if (rx.status !== 'draft') throw new HttpError(409, 'Only draft prescriptions can be signed');
  if (Number(rx.doctor_user_id) !== req.user!.user_id) throw new HttpError(403, 'Only the prescriber can sign');
  const b = parse(z.object({ signature_password: z.string().min(1, 'Enter your password to sign'), override_reason: opt(z.string().max(1000)) }), req.body);
  const doctor: any = await User.findByPk(req.user!.user_id);
  if (!(await verifyPassword(b.signature_password, doctor.password_hash))) throw new HttpError(401, 'Enter your password to sign');
  const pid = Number(rx.Visit.MedicalRecord.patient_id);
  const ids = rx.items.map((i: any) => Number(i.medicine_id));
  const warnings = await checkPrescription(pid, ids);
  const reason = b.override_reason ?? rx.override_reason;
  if (warnings.some((w) => w.severity === 'critical') && !reason) throw new HttpError(409, 'Safety warnings need review before this prescription can be signed', { warnings });
  const meds: any[] = await Medicine.findAll({ where: { medicine_id: { [Op.in]: ids } } });
  await sequelize.transaction(async (t) => {
    if (reason !== rx.override_reason) await rx.update({ override_reason: reason }, { transaction: t });
    await applySignature(rx, rx.items, meds, doctor, pid, t);
  });
  await audit(req, { action: 'PRESCRIPTION_SIGNED', entityType: 'Prescription', entityId: rx.prescription_id, patientId: pid, details: { override_reason: reason ?? null } });
  res.json(rx);
}));

clinicalRouter.get('/prescriptions/:id/pdf', asyncHandler(async (req, res) => { // F-032
  const rx: any = await Prescription.findByPk(req.params.id as string, { include: [{ model: PrescriptionItem, as: 'items', include: [Medicine] }, { model: User, as: 'doctor' },
    { model: Visit, include: [{ model: MedicalRecord, include: [{ model: Patient, include: [PatientAllergy] }] }] }] });
  if (!rx) throw new HttpError(404, 'Prescription not found');
  const pid = rx.Visit.MedicalRecord.patient_id;
  if (!canReadClinical(req, pid) && !req.user!.permissions.has('pharmacy.dispense')) throw new HttpError(403, 'Not allowed');
  if (rx.status === 'draft') throw new HttpError(409, 'Sign the prescription before printing');
  await audit(req, { action: 'PRESCRIPTION_PRINTED', entityType: 'Prescription', entityId: rx.prescription_id, patientId: pid });
  res.type('application/pdf').setHeader('Content-Disposition', `inline; filename="rx-${rx.prescription_id}.pdf"`);
  await prescriptionPdf(rx, res);
}));

/* ======================= Medical images (F-035) ======================= */
clinicalRouter.post('/visits/:id/images', requirePermission('images.upload'), asyncHandler(async (req, res) => {
  const v = await visitOr404(req.params.id as string);
  const b = parse(z.object({ dataUrl: z.string(), image_type: z.enum(['X-ray', 'MRI', 'CT', 'Ultrasound', 'ECG', 'Photo', 'Document', 'Other']), description: opt(z.string().max(2000)) }), req.body);
  let file; try { file = parseDataUrl(b.dataUrl); } catch (e: any) { throw new HttpError(400, e.message); }
  let key; try { key = await saveFile('images', file.mime, file.buf); } catch (e: any) { throw new HttpError(400, e.message); }
  const img: any = await MedicalImage.create({ visit_id: v.visit_id, uploaded_by: req.user!.user_id, image_type: b.image_type, description: b.description ?? null, file_url: key });
  await audit(req, { action: 'IMAGE_UPLOADED', entityType: 'MedicalImage', entityId: img.image_id, patientId: patientIdOf(v) });
  res.status(201).json(img);
}));
clinicalRouter.get('/images/:id/file', asyncHandler(async (req, res) => {
  const img: any = await MedicalImage.findByPk(req.params.id as string, { include: [{ model: Visit, include: [MedicalRecord] }] });
  if (!img) throw new HttpError(404, 'Image not found');
  const pid = img.Visit.MedicalRecord.patient_id;
  if (!canReadClinical(req, pid) && !req.user!.permissions.has('images.upload')) throw new HttpError(403, 'Not allowed');
  await audit(req, { action: 'IMAGE_VIEWED', entityType: 'MedicalImage', entityId: img.image_id, patientId: pid });
  const { mime, buf } = await readFile(img.file_url);
  res.type(mime).send(buf);
}));

/* ======================= Referrals (F-038) ======================= */
clinicalRouter.post('/visits/:id/referrals', requirePermission('notes.write'), asyncHandler(async (req, res) => {
  const v = await visitOr404(req.params.id as string);
  const b = parse(z.object({ referred_to: z.string().trim().min(2).max(120), specialty: opt(z.string().max(100)), referred_to_user_id: opt(z.coerce.number().int()),
    reason: z.string().trim().min(3).max(5000), follow_up_at: opt(z.string().datetime({ offset: true }).or(dateStr)) }), req.body);
  const r: any = await Referral.create({ ...b, visit_id: v.visit_id, referred_by: req.user!.user_id, follow_up_at: b.follow_up_at ? new Date(b.follow_up_at) : null, status: 'sent' });
  if (b.referred_to_user_id) {
    const n: any = await Notification.create({ user_id: b.referred_to_user_id, type: 'referral', link: `/visits/${v.visit_id}`,
      message: `New referral from ${req.user!.full_name}: ${v.MedicalRecord.Patient.full_name} (${b.specialty ?? b.referred_to})` });
    emitToUser(b.referred_to_user_id, 'notification', n.toJSON());
  }
  await audit(req, { action: 'REFERRAL_CREATED', entityType: 'Referral', entityId: r.referral_id, patientId: patientIdOf(v) });
  res.status(201).json(r);
}));
clinicalRouter.get('/referrals', requirePermission('notes.write'), asyncHandler(async (req, res) => {
  const where = req.query.direction === 'sent' ? { referred_by: req.user!.user_id } : { referred_to_user_id: req.user!.user_id };
  res.json(await Referral.findAll({ where, order: [['created_at', 'DESC']], limit: 100, include: [{ model: User, as: 'referrer', attributes: ['full_name'] },
    { model: Visit, include: [{ model: MedicalRecord, include: [{ model: Patient, attributes: ['patient_id', 'mrn', 'full_name'] }] }] }] }));
}));
clinicalRouter.post('/referrals/:id/status', requirePermission('notes.write'), asyncHandler(async (req, res) => {
  const { status } = parse(z.object({ status: z.enum(['accepted', 'declined', 'completed']) }), req.body);
  const r: any = await Referral.findByPk(req.params.id as string);
  if (!r) throw new HttpError(404, 'Referral not found');
  if (Number(r.referred_to_user_id) !== req.user!.user_id) throw new HttpError(403, 'Only the receiving doctor can update this referral');
  await r.update({ status }); res.json(r);
}));
clinicalRouter.get('/referrals/:id/letter.pdf', requirePermission('notes.write'), asyncHandler(async (req, res) => { // 1.5.2 Referral letters
  const r: any = await Referral.findByPk(req.params.id as string, { include: [{ model: User, as: 'referrer' }, { model: Visit, include: [{ model: MedicalRecord, include: [{ model: Patient, include: [PatientAllergy] }] }] }] });
  if (!r) throw new HttpError(404, 'Referral not found');
  const pid = r.Visit.MedicalRecord.patient_id;
  const [problems, meds] = await Promise.all([ProblemListItem.findAll({ where: { patient_id: pid, status: 'active' } }), PatientMedication.findAll({ where: { patient_id: pid, status: 'active' } })]);
  await audit(req, { action: 'REFERRAL_LETTER_PRINTED', entityType: 'Referral', entityId: r.referral_id, patientId: pid });
  res.type('application/pdf');
  await referralLetterPdf(r, problems, meds, res);
}));

/* ======================= Discharge summary (F-057, UC-14) ======================= */
clinicalRouter.post('/visits/:id/discharge-summary', requirePermission('discharge.write'), asyncHandler(async (req, res) => {
  const v = await visitOr404(req.params.id as string);
  const b = parse(z.object({ summary_text: z.string().trim().min(10).max(20000), diagnosis: opt(z.string().max(5000)), discharge_medications: opt(z.string().max(5000)),
    follow_up_instructions: opt(z.string().max(5000)), discharge: z.boolean().default(true) }), req.body);
  if (await DischargeSummary.count({ where: { visit_id: v.visit_id } })) throw new HttpError(409, 'This visit already has a discharge summary');
  const { discharge, ...data } = b;
  const ds: any = await DischargeSummary.create({ ...data, visit_id: v.visit_id, doctor_user_id: req.user!.user_id });
  if (discharge && v.status === 'open') {
    await v.update({ status: 'discharged', discharged_at: new Date() });
    await Patient.update({ category: 'OPD' }, { where: { patient_id: patientIdOf(v) } });
  }
  await audit(req, { action: 'DISCHARGE_SUMMARY_CREATED', entityType: 'DischargeSummary', entityId: ds.discharge_summary_id, patientId: patientIdOf(v) });
  res.status(201).json(ds);
}));
clinicalRouter.get('/visits/:id/discharge-summary.pdf', asyncHandler(async (req, res) => {
  const v: any = await Visit.findByPk(req.params.id as string, { include: [{ model: DischargeSummary, include: [{ model: User, as: 'doctor' }] }, { model: MedicalRecord, include: [{ model: Patient, include: [PatientAllergy] }] }, { model: Ward }] });
  if (!v?.DischargeSummary) throw new HttpError(404, 'No discharge summary');
  const pid = v.MedicalRecord.patient_id;
  if (!canReadClinical(req, pid)) throw new HttpError(403, 'Not allowed');
  await audit(req, { action: 'DISCHARGE_SUMMARY_PRINTED', entityType: 'DischargeSummary', entityId: v.DischargeSummary.discharge_summary_id, patientId: pid });
  res.type('application/pdf');
  await dischargeSummaryPdf(v, res);
}));

/* ======================= Nursing: care plans & medication administration (1.6 Nurse) ======================= */
clinicalRouter.post('/visits/:id/care-plans', requirePermission('nursing.write', 'notes.write'), asyncHandler(async (req, res) => {
  const v = await visitOr404(req.params.id as string); assertOpen(v);
  const b = parse(z.object({ goal: z.string().trim().min(3).max(2000), interventions: opt(z.string().max(5000)) }), req.body);
  const cp: any = await CarePlan.create({ ...b, visit_id: v.visit_id, author_user_id: req.user!.user_id, status: 'active' });
  await audit(req, { action: 'CARE_PLAN_CREATED', entityType: 'CarePlan', entityId: cp.care_plan_id, patientId: patientIdOf(v) });
  res.status(201).json(cp);
}));
clinicalRouter.put('/care-plans/:id', requirePermission('nursing.write', 'notes.write'), asyncHandler(async (req, res) => {
  const cp: any = await CarePlan.findByPk(req.params.id as string, { include: [{ model: Visit, include: [MedicalRecord] }] });
  if (!cp) throw new HttpError(404, 'Care plan not found');
  await cp.update(parse(z.object({ goal: z.string().min(3).max(2000).optional(), interventions: opt(z.string().max(5000)), status: z.enum(['active', 'met', 'discontinued']).optional() }), req.body));
  await audit(req, { action: 'CARE_PLAN_UPDATED', entityType: 'CarePlan', entityId: cp.care_plan_id, patientId: cp.Visit.MedicalRecord.patient_id });
  res.json(cp);
}));
clinicalRouter.post('/visits/:id/medication-administrations', requirePermission('nursing.write'), asyncHandler(async (req, res) => {
  const v = await visitOr404(req.params.id as string); assertOpen(v);
  const b = parse(z.object({ prescription_item_id: opt(z.coerce.number().int()), medicine_name: z.string().trim().min(1).max(150), dose_given: z.string().trim().min(1).max(80),
    route: opt(z.enum(['PO', 'IV', 'IM', 'SC', 'SL', 'INH', 'TOP', 'PR', 'Other'])), administered_at: z.string().datetime({ offset: true }).optional(), notes: opt(z.string().max(2000)) }), req.body);
  // Safety: block administering a drug the patient has a critical allergy to unless documented in notes
  const pid = patientIdOf(v);
  const allergies: any[] = await PatientAllergy.findAll({ where: { patient_id: pid, is_critical: true } });
  const hit = allergies.find((a) => b.medicine_name.toLowerCase().includes(a.allergen.toLowerCase()));
  if (hit && !b.notes) throw new HttpError(409, `Critical allergy on file: ${hit.allergen}. Document the reason in notes to proceed.`);
  const ma: any = await MedicationAdministration.create({ ...b, visit_id: v.visit_id, administered_by: req.user!.user_id, administered_at: b.administered_at ? new Date(b.administered_at) : new Date() });
  await audit(req, { action: 'MEDICATION_ADMINISTERED', entityType: 'MedicationAdministration', entityId: ma.administration_id, patientId: pid });
  res.status(201).json(ma);
}));

/* ======================= Patient-level clinical lists ======================= */
type ListDef = { path: string; model: any; pk: string; schema: z.ZodObject<any>; perms: any[]; recordedBy?: string; order: string };
const LISTS: ListDef[] = [
  { path: 'problems', model: ProblemListItem, pk: 'problem_id', recordedBy: 'recorded_by', order: 'onset_date', perms: ['notes.write'], // F-056
    schema: z.object({ icd10_code: z.string().trim().regex(/^[A-TV-Z][0-9][0-9A-Z](\.[0-9A-Z]{1,4})?$/i, 'Enter a valid ICD-10-CM code'), description: z.string().trim().min(2).max(255),
      status: z.enum(['active', 'resolved', 'inactive']).default('active'), onset_date: opt(dateStr), resolved_date: opt(dateStr) }) },
  { path: 'immunizations', model: Immunization, pk: 'immunization_id', recordedBy: 'administered_by', order: 'administered_at', perms: ['notes.write', 'nursing.write', 'vitals.record'], // F-053
    schema: z.object({ vaccine_name: z.string().trim().min(2).max(120), cvx_code: opt(z.string().max(10)), dose_number: opt(z.coerce.number().int().min(1).max(10)),
      administered_at: dateStr, lot_number: opt(z.string().max(40)), notes: opt(z.string().max(2000)) }) },
  { path: 'surgeries', model: SurgicalHistory, pk: 'surgery_id', order: 'performed_on', perms: ['notes.write', 'nursing.write'], // F-054
    schema: z.object({ procedure_name: z.string().trim().min(2).max(150), cpt_code: opt(z.string().regex(/^\d{4}[0-9A-Z]$/, 'CPT codes are 5 characters')), performed_on: opt(dateStr),
      facility: opt(z.string().max(150)), notes: opt(z.string().max(2000)) }) },
  { path: 'medications', model: PatientMedication, pk: 'patient_medication_id', order: 'start_date', perms: ['notes.write', 'nursing.write', 'prescriptions.write'], // F-055
    schema: z.object({ medicine_id: opt(z.coerce.number().int()), name: z.string().trim().min(2).max(150), dosage: opt(z.string().max(80)), frequency: opt(z.string().max(80)),
      start_date: opt(dateStr), end_date: opt(dateStr), status: z.enum(['active', 'discontinued', 'completed']).default('active') }) },
];
for (const L of LISTS) {
  clinicalRouter.get(`/patients/:pid/${L.path}`, asyncHandler(async (req, res) => {
    const p = await patientOr404(req.params.pid as string);
    if (!canReadClinical(req, p.patient_id) && !(L.path === 'medications' && req.user!.permissions.has('pharmacy.dispense'))) throw new HttpError(403, 'Not allowed');
    res.json(await L.model.findAll({ where: { patient_id: p.patient_id }, order: [[L.order, 'DESC NULLS LAST'], ['created_at', 'DESC']] }));
  }));
  clinicalRouter.post(`/patients/:pid/${L.path}`, requirePermission(...L.perms), asyncHandler(async (req, res) => {
    const p = await patientOr404(req.params.pid as string);
    const row = await L.model.create({ ...parse(L.schema, req.body), patient_id: p.patient_id, ...(L.recordedBy ? { [L.recordedBy]: req.user!.user_id } : {}) });
    await audit(req, { action: `${L.path.toUpperCase()}_ADDED`, entityType: L.model.name, entityId: row[L.pk], patientId: p.patient_id });
    res.status(201).json(row);
  }));
  clinicalRouter.put(`/patients/:pid/${L.path}/:id`, requirePermission(...L.perms), asyncHandler(async (req, res) => {
    const row: any = await L.model.findOne({ where: { [L.pk]: req.params.id, patient_id: req.params.pid } });
    if (!row) throw new HttpError(404, 'Not found');
    await row.update(parse(L.schema.partial(), req.body));
    await audit(req, { action: `${L.path.toUpperCase()}_UPDATED`, entityType: L.model.name, entityId: row[L.pk], patientId: row.patient_id });
    res.json(row);
  }));
  clinicalRouter.delete(`/patients/:pid/${L.path}/:id`, requirePermission(...L.perms), asyncHandler(async (req, res) => {
    const row: any = await L.model.findOne({ where: { [L.pk]: req.params.id, patient_id: req.params.pid } });
    if (!row) throw new HttpError(404, 'Not found');
    await row.destroy(); // entered in error
    await audit(req, { action: `${L.path.toUpperCase()}_REMOVED`, entityType: L.model.name, entityId: req.params.id as string, patientId: row.patient_id });
    res.json({ ok: true });
  }));
}

/** F-027: complete medical history in one call — the clinician's chart summary. */
clinicalRouter.get('/patients/:pid/summary', asyncHandler(async (req, res) => {
  const p = await patientOr404(req.params.pid as string);
  if (!canReadClinical(req, p.patient_id)) throw new HttpError(403, 'Not allowed');
  const rid = p.MedicalRecord.record_id;
  const [problems, medications, immunizations, surgeries, allergies, visits, lastVitals] = await Promise.all([
    ProblemListItem.findAll({ where: { patient_id: p.patient_id }, order: [['status', 'ASC'], ['onset_date', 'DESC NULLS LAST']] }),
    PatientMedication.findAll({ where: { patient_id: p.patient_id }, order: [['status', 'ASC'], ['start_date', 'DESC NULLS LAST']] }),
    Immunization.findAll({ where: { patient_id: p.patient_id }, order: [['administered_at', 'DESC']] }),
    SurgicalHistory.findAll({ where: { patient_id: p.patient_id }, order: [['performed_on', 'DESC NULLS LAST']] }),
    PatientAllergy.findAll({ where: { patient_id: p.patient_id } }),
    Visit.findAll({ where: { record_id: rid }, order: [['created_at', 'DESC']], limit: 50, include: [{ model: User, as: 'doctor', attributes: ['full_name', 'specialty'] },
      { model: ClinicalNote, where: { status: 'final' }, required: false, attributes: ['note_id', 'assessment', 'note_type'] }, { model: DischargeSummary, attributes: ['discharge_summary_id', 'diagnosis'] }] }),
    VitalSign.findOne({ include: [{ model: Visit, where: { record_id: rid }, attributes: [] }], order: [['created_at', 'DESC']] }),
  ]);
  await audit(req, { action: 'CHART_SUMMARY_VIEWED', entityType: 'Patient', entityId: p.patient_id, patientId: p.patient_id });
  res.json({ problems, medications, immunizations, surgeries, allergies, visits, last_vitals: lastVitals });
}));

/* ======================= Doctor & nurse work lists ======================= */
clinicalRouter.get('/inpatients', requirePermission(...CLINICAL_READ), asyncHandler(async (req, res) => { // ward census
  const where: any = { status: 'open', visit_type: { [Op.in]: ['IPD', 'Emergency'] } };
  if (req.query.wardId) where.ward_id = String(req.query.wardId);
  res.json(await Visit.findAll({ where, order: [['admitted_at', 'ASC']], include: [{ model: Ward, attributes: ['name'] }, { model: User, as: 'doctor', attributes: ['full_name'] },
    { model: MedicalRecord, include: [{ model: Patient, attributes: ['patient_id', 'mrn', 'full_name', 'date_of_birth', 'gender'], include: [{ model: PatientAllergy, where: { is_critical: true }, required: false }] }] },
    { model: VitalSign, separate: true, order: [['created_at', 'DESC']] }] }));
}));
clinicalRouter.get('/open-visits', requirePermission(...CLINICAL_READ), asyncHandler(async (req, res) => {
  const where: any = { status: 'open', visit_type: 'OPD' };
  if (req.user!.role === 'doctor') where.doctor_user_id = req.user!.user_id;
  res.json(await Visit.findAll({ where, order: [['created_at', 'ASC']], include: [{ model: MedicalRecord, include: [{ model: Patient, attributes: ['patient_id', 'mrn', 'full_name'] }] }, { model: User, as: 'doctor', attributes: ['full_name'] }] }));
}));

void Role;
