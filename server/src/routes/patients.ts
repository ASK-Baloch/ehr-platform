import { Router } from 'express';
import crypto from 'crypto';
import { Op, Transaction } from 'sequelize';
import { z } from 'zod';
import { sequelize } from '../db';
import {
  Appointment, Department, EmergencyContact, FamilyMedicalHistory, MedicalRecord, Patient, PatientAllergy, PatientInsurance, User, Visit, Ward,
} from '../models';
import { authenticate, requirePermission } from '../middleware/auth';
import { audit } from '../services/audit';
import { loadAccessiblePatient } from '../services/patient-access';
import { parseDataUrl, readFile, saveFile } from '../services/storage';
import { encrypt } from '../utils/crypto';
import { asyncHandler, HttpError, pageParams, parse } from '../utils/http';
import { patientCardPdf, patientSummaryPdf } from '../services/pdf';

export const patientsRouter = Router();
patientsRouter.use(authenticate);

/* ---------- helpers ---------- */
/** F-011: unique 8-digit MRN. Random (not sequential) so MRNs don't reveal patient volume. */
export async function generateMrn(t?: Transaction): Promise<string> {
  for (let i = 0; i < 20; i++) {
    const mrn = String(crypto.randomInt(10_000_000, 100_000_000));
    if (!(await Patient.count({ where: { mrn }, transaction: t }))) return mrn;
  }
  throw new Error('Could not generate a unique MRN');
}

const US_STATES = ['AL','AK','AZ','AR','CA','CO','CT','DE','DC','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT','VA','WA','WV','WI','WY','PR','GU','VI','AS','MP'];
const phone = z.string().trim().regex(/^[0-9()+\-.\s]{7,20}$/, 'Enter a valid phone number');
const opt = <T extends z.ZodTypeAny>(s: T) => s.optional().nullable().or(z.literal('').transform(() => null));

export const demographics = z.object({
  full_name: z.string().trim().min(2).max(150),
  date_of_birth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => new Date(d) <= new Date() && new Date(d) > new Date('1900-01-01'), 'Enter a valid date of birth'),
  gender: z.enum(['female', 'male', 'non-binary', 'other', 'unknown']),
  blood_group: opt(z.enum(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'])),
  phone: opt(phone), email: opt(z.string().trim().toLowerCase().email()),
  address_line1: opt(z.string().max(150)), address_line2: opt(z.string().max(150)), city: opt(z.string().max(80)),
  state: opt(z.enum(US_STATES as [string, ...string[]])), zip: opt(z.string().regex(/^\d{5}(-\d{4})?$/, 'ZIP must be 5 or 9 digits')),
  ssn: opt(z.string().regex(/^\d{3}-?\d{2}-?\d{4}$/, 'SSN must be 9 digits')),
  category: z.enum(['OPD', 'IPD', 'Emergency']).default('OPD'),
  preferred_language: opt(z.string().max(10)),
});
const contactBody = z.object({ name: z.string().trim().min(2).max(120), relationship: z.string().trim().min(1).max(50), phone, email: opt(z.string().email()) });
const insuranceBody = z.object({
  provider_name: z.string().trim().min(2).max(120), policy_number: z.string().trim().min(2).max(80), valid_until: opt(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)),
  payer_id: opt(z.string().max(40)), group_number: opt(z.string().max(60)), subscriber_name: opt(z.string().max(150)),
  subscriber_relationship: opt(z.enum(['self', 'spouse', 'child', 'other'])), is_primary: z.boolean().default(true),
});
const allergyBody = z.object({
  allergen: z.string().trim().min(1).max(120), reaction: opt(z.string().max(120)), severity: opt(z.enum(['mild', 'moderate', 'severe', 'life-threatening'])),
  is_critical: z.boolean().default(false), medicine_id: opt(z.coerce.number().int()),
});
const familyBody = z.object({ relationship: z.string().trim().min(1).max(50), condition_name: z.string().trim().min(1).max(120), notes: opt(z.string().max(2000)) });

function applySsn(data: any) {
  if (data.ssn === undefined) return data;
  const { ssn, ...rest } = data;
  if (!ssn) return { ...rest, ssn_enc: null, ssn_last4: null };
  const digits = ssn.replace(/\D/g, '');
  return { ...rest, ssn_enc: encrypt(digits), ssn_last4: digits.slice(-4) }; // F-076: SSN encrypted at rest; only last 4 shown
}

const PUBLIC_ATTRS = { exclude: ['ssn_enc'] };
const FULL_INCLUDE = [EmergencyContact, PatientInsurance, PatientAllergy, FamilyMedicalHistory, MedicalRecord];

/* ---------- search (F-020, UC-05) ---------- */
patientsRouter.get('/', requirePermission('patients.view'), asyncHandler(async (req, res) => {
  const { limit, offset, page, pageSize } = pageParams(req.query);
  const q = String(req.query.q ?? '').trim();
  const where: any = {};
  if (q) {
    const digits = q.replace(/\D/g, '');
    const ors: any[] = [{ full_name: { [Op.iLike]: `%${q}%` } }];
    if (/^\d{8}$/.test(q)) ors.push({ mrn: q });
    else if (digits.length >= 3) ors.push({ mrn: { [Op.startsWith]: digits } });
    if (digits.length >= 4) ors.push(sequelize.where(sequelize.fn('regexp_replace', sequelize.col('phone'), '[^0-9]', '', 'g'), { [Op.like]: `%${digits}%` }));
    where[Op.or] = ors;
  }
  if (req.query.category) where.category = String(req.query.category);
  const { rows, count } = await Patient.findAndCountAll({
    where, limit, offset, order: [['full_name', 'ASC']], attributes: ['patient_id', 'mrn', 'full_name', 'date_of_birth', 'gender', 'phone', 'category', 'status', 'photo_url'],
    include: [{ model: PatientAllergy, where: { is_critical: true }, required: false, attributes: ['allergen'] }],
    distinct: true,
  });
  if (q) await audit(req, { action: 'PATIENT_SEARCH', entityType: 'Patient', details: { query_length: q.length, results: count } });
  res.json({ rows, total: count, page, pageSize });
}));

/* ---------- register (F-011–F-016, F-023, UC-04) ---------- */
patientsRouter.post('/', requirePermission('patients.register'), asyncHandler(async (req, res) => {
  const body = parse(demographics.extend({
    emergency_contacts: z.array(contactBody).default([]), insurance: z.array(insuranceBody).default([]),
    allergies: z.array(allergyBody).default([]), family_history: z.array(familyBody).default([]),
    confirm_duplicate: z.boolean().default(false),
  }), req.body);
  // UC-04 alt 2: obvious duplicates (same name + DOB, or same phone + DOB) need explicit confirmation.
  const dupOr: any[] = [{ full_name: { [Op.iLike]: body.full_name } }];
  if (body.phone) dupOr.push({ phone: body.phone });
  const dups = await Patient.findAll({ where: { date_of_birth: body.date_of_birth, [Op.or]: dupOr }, attributes: ['patient_id', 'mrn', 'full_name', 'date_of_birth', 'phone'] });
  if (dups.length && !body.confirm_duplicate) throw new HttpError(409, 'A patient with the same name or phone and date of birth already exists', { duplicates: dups });

  const patient: any = await sequelize.transaction(async (t) => {
    const { emergency_contacts, insurance, allergies, family_history, confirm_duplicate: _c, ...demo } = body;
    const p: any = await Patient.create({ ...applySsn(demo), mrn: await generateMrn(t) }, { transaction: t });
    await MedicalRecord.create({ patient_id: p.patient_id }, { transaction: t }); // UC-04 post-condition 2
    const pid = { patient_id: p.patient_id };
    await EmergencyContact.bulkCreate(emergency_contacts.map((c) => ({ ...c, ...pid })), { transaction: t });
    await PatientInsurance.bulkCreate(insurance.map((c) => ({ ...c, ...pid })), { transaction: t });
    await PatientAllergy.bulkCreate(allergies.map((c) => ({ ...c, ...pid })), { transaction: t });
    await FamilyMedicalHistory.bulkCreate(family_history.map((c) => ({ ...c, ...pid })), { transaction: t });
    return p;
  });
  await audit(req, { action: 'PATIENT_REGISTERED', entityType: 'Patient', entityId: patient.patient_id, patientId: patient.patient_id, details: { duplicate_confirmed: dups.length > 0 } });
  res.status(201).json(await Patient.findByPk(patient.patient_id, { attributes: PUBLIC_ATTRS, include: FULL_INCLUDE }));
}));

/* ---------- view (F-017, F-027, UC-05) ---------- */
patientsRouter.get('/:id', asyncHandler(async (req, res) => {
  const p = await loadAccessiblePatient(req, req.params.id as string, { include: FULL_INCLUDE });
  await audit(req, { action: 'PATIENT_VIEWED', entityType: 'Patient', entityId: p.patient_id, patientId: p.patient_id });
  const json = p.toJSON(); delete json.ssn_enc;
  res.json(json);
}));

patientsRouter.put('/:id', requirePermission('patients.register'), asyncHandler(async (req, res) => {
  const p: any = await Patient.findByPk(req.params.id as string);
  if (!p) throw new HttpError(404, 'Patient not found');
  const body = parse(demographics.partial().extend({ status: z.enum(['active', 'inactive', 'deceased']).optional() }), req.body);
  await p.update(applySsn(body));
  await audit(req, { action: 'PATIENT_UPDATED', entityType: 'Patient', entityId: p.patient_id, patientId: p.patient_id, details: { fields: Object.keys(body) } });
  res.json(await Patient.findByPk(p.patient_id, { attributes: PUBLIC_ATTRS, include: FULL_INCLUDE }));
}));

/* ---------- supporting details (UC-06) ---------- */
type Sub = { path: string; model: any; pk: string; schema: z.ZodObject<any>; perms: any[] };
const SUBS: Sub[] = [
  { path: 'emergency-contacts', model: EmergencyContact, pk: 'contact_id', schema: contactBody, perms: ['patients.register'] },
  { path: 'insurance', model: PatientInsurance, pk: 'patient_insurance_id', schema: insuranceBody, perms: ['patients.register', 'billing.manage'] },
  { path: 'allergies', model: PatientAllergy, pk: 'patient_allergy_id', schema: allergyBody, perms: ['patients.register', 'notes.write', 'vitals.record', 'prescriptions.write'] },
  { path: 'family-history', model: FamilyMedicalHistory, pk: 'family_history_id', schema: familyBody, perms: ['patients.register', 'notes.write', 'nursing.write'] },
];
for (const s of SUBS) {
  patientsRouter.post(`/:id/${s.path}`, requirePermission(...s.perms), asyncHandler(async (req, res) => {
    const p: any = await Patient.findByPk(req.params.id as string);
    if (!p) throw new HttpError(404, 'Patient not found');
    const row = await s.model.create({ ...parse(s.schema, req.body), patient_id: p.patient_id });
    await audit(req, { action: `PATIENT_${s.path.toUpperCase().replace('-', '_')}_ADDED`, entityType: s.model.name, entityId: row[s.pk], patientId: p.patient_id });
    res.status(201).json(row);
  }));
  patientsRouter.put(`/:id/${s.path}/:subId`, requirePermission(...s.perms), asyncHandler(async (req, res) => {
    const row: any = await s.model.findOne({ where: { [s.pk]: req.params.subId, patient_id: req.params.id } });
    if (!row) throw new HttpError(404, 'Record not found');
    await row.update(parse(s.schema.partial(), req.body));
    await audit(req, { action: `PATIENT_${s.path.toUpperCase().replace('-', '_')}_UPDATED`, entityType: s.model.name, entityId: row[s.pk], patientId: row.patient_id });
    res.json(row);
  }));
  patientsRouter.delete(`/:id/${s.path}/:subId`, requirePermission(...s.perms), asyncHandler(async (req, res) => {
    const row: any = await s.model.findOne({ where: { [s.pk]: req.params.subId, patient_id: req.params.id } });
    if (!row) throw new HttpError(404, 'Record not found');
    await row.destroy();
    await audit(req, { action: `PATIENT_${s.path.toUpperCase().replace('-', '_')}_REMOVED`, entityType: s.model.name, entityId: req.params.subId as string, patientId: row.patient_id });
    res.json({ ok: true });
  }));
}

/* ---------- photo (F-016, webcam via 2.5.2) ---------- */
patientsRouter.post('/:id/photo', requirePermission('patients.register'), asyncHandler(async (req, res) => {
  const p: any = await Patient.findByPk(req.params.id as string);
  if (!p) throw new HttpError(404, 'Patient not found');
  const { dataUrl } = parse(z.object({ dataUrl: z.string().max(21_000_000) }), req.body);
  let file;
  try { file = parseDataUrl(dataUrl); } catch (e: any) { throw new HttpError(400, e.message); }
  if (!file.mime.startsWith('image/')) throw new HttpError(400, 'Photo must be an image');
  let key;
  try { key = await saveFile('photos', file.mime, file.buf); } catch (e: any) { throw new HttpError(400, e.message); }
  await p.update({ photo_url: key });
  await audit(req, { action: 'PATIENT_PHOTO_UPDATED', entityType: 'Patient', entityId: p.patient_id, patientId: p.patient_id });
  res.json({ photo_url: key });
}));

patientsRouter.get('/:id/photo', asyncHandler(async (req, res) => {
  const p = await loadAccessiblePatient(req, req.params.id as string);
  if (!p.photo_url) throw new HttpError(404, 'No photo');
  const { mime, buf } = await readFile(p.photo_url);
  res.type(mime).send(buf);
}));

/* ---------- visit history (F-018) & admission/discharge (F-022) ---------- */
patientsRouter.get('/:id/visits', asyncHandler(async (req, res) => {
  const p = await loadAccessiblePatient(req, req.params.id as string, { include: [MedicalRecord] });
  const visits = await Visit.findAll({
    where: { record_id: p.MedicalRecord.record_id }, order: [['created_at', 'DESC']],
    include: [{ model: User, as: 'doctor', attributes: ['user_id', 'full_name', 'specialty'] }, { model: Ward, attributes: ['ward_id', 'name'] }],
  });
  const appointments = await Appointment.findAll({ where: { patient_id: p.patient_id }, order: [['appointment_at', 'DESC']], limit: 100,
    include: [{ model: User, as: 'doctor', attributes: ['user_id', 'full_name', 'specialty'] }] });
  res.json({ visits, appointments });
}));

patientsRouter.post('/:id/admit', requirePermission('discharge.write', 'patients.register'), asyncHandler(async (req, res) => {
  const p: any = await Patient.findByPk(req.params.id as string, { include: [MedicalRecord] });
  if (!p) throw new HttpError(404, 'Patient not found');
  const body = parse(z.object({
    visit_type: z.enum(['IPD', 'Emergency']).default('IPD'), ward_id: opt(z.coerce.number().int()), bed_number: opt(z.string().max(20)),
    doctor_user_id: opt(z.coerce.number().int()), chief_complaint: opt(z.string().max(2000)), admitted_at: z.string().datetime({ offset: true }).optional(),
  }), req.body);
  const open = await Visit.count({ where: { record_id: p.MedicalRecord.record_id, visit_type: { [Op.in]: ['IPD', 'Emergency'] }, discharged_at: null, status: 'open' } });
  if (open) throw new HttpError(409, 'Patient is already admitted');
  if (body.ward_id && body.bed_number) {
    const taken = await Visit.count({ where: { ward_id: body.ward_id, bed_number: body.bed_number, discharged_at: null, status: 'open' } });
    if (taken) throw new HttpError(409, 'That bed is occupied');
  }
  const v: any = await Visit.create({ ...body, record_id: p.MedicalRecord.record_id, admitted_at: body.admitted_at ? new Date(body.admitted_at) : new Date(), status: 'open' });
  await p.update({ category: body.visit_type });
  await audit(req, { action: 'PATIENT_ADMITTED', entityType: 'Visit', entityId: v.visit_id, patientId: p.patient_id });
  res.status(201).json(v);
}));

patientsRouter.post('/:id/discharge', requirePermission('discharge.write'), asyncHandler(async (req, res) => {
  const p: any = await Patient.findByPk(req.params.id as string, { include: [MedicalRecord] });
  if (!p) throw new HttpError(404, 'Patient not found');
  const v: any = await Visit.findOne({ where: { record_id: p.MedicalRecord.record_id, discharged_at: null, status: 'open', visit_type: { [Op.in]: ['IPD', 'Emergency'] } } });
  if (!v) throw new HttpError(409, 'Patient is not currently admitted');
  await v.update({ discharged_at: new Date(), status: 'discharged' });
  await p.update({ category: 'OPD' });
  await audit(req, { action: 'PATIENT_DISCHARGED', entityType: 'Visit', entityId: v.visit_id, patientId: p.patient_id });
  res.json(v);
}));

/* ---------- PDF export (F-019) and registration card (F-021) ---------- */
patientsRouter.get('/:id/export.pdf', asyncHandler(async (req, res) => {
  const p = await loadAccessiblePatient(req, req.params.id as string, { include: FULL_INCLUDE });
  if (req.user!.role !== 'patient' && !req.user!.permissions.has('patients.export') && !req.user!.permissions.has('patients.register')) throw new HttpError(403, 'You do not have permission to export patient data');
  await audit(req, { action: 'PATIENT_EXPORTED_PDF', entityType: 'Patient', entityId: p.patient_id, patientId: p.patient_id });
  res.type('application/pdf').setHeader('Content-Disposition', `attachment; filename="patient-${p.mrn}.pdf"`);
  await patientSummaryPdf(p, res);
}));

patientsRouter.get('/:id/card.pdf', asyncHandler(async (req, res) => {
  const p = await loadAccessiblePatient(req, req.params.id as string);
  await audit(req, { action: 'PATIENT_CARD_PRINTED', entityType: 'Patient', entityId: p.patient_id, patientId: p.patient_id });
  res.type('application/pdf').setHeader('Content-Disposition', `inline; filename="card-${p.mrn}.pdf"`);
  await patientCardPdf(p, res);
}));

/* ---------- reference lists ---------- */
export const referenceRouter = Router();
referenceRouter.use(authenticate);
referenceRouter.get('/doctors', asyncHandler(async (_req, res) => {
  res.json(await User.findAll({
    where: { status: 'active' }, attributes: ['user_id', 'full_name', 'specialty', 'department_id'],
    include: [{ model: (await import('../models')).Role, where: { code: 'doctor' }, attributes: [] }, { model: Department, attributes: ['name'] }], order: [['full_name', 'ASC']],
  }));
}));
referenceRouter.get('/wards', asyncHandler(async (_req, res) => {
  const wards: any[] = await Ward.findAll({ where: { status: 'active' }, include: [{ model: Department, attributes: ['name'] }], order: [['name', 'ASC']] });
  const occupied: any[] = await Visit.findAll({ where: { discharged_at: null, status: 'open', ward_id: { [Op.ne]: null } }, attributes: ['ward_id', 'bed_number'], raw: true });
  res.json(wards.map((w) => ({ ...w.toJSON(), occupied_beds: occupied.filter((o) => String(o.ward_id) === String(w.ward_id)).map((o) => o.bed_number) })));
}));
