import { Router } from 'express';
import { Op } from 'sequelize';
import { z } from 'zod';
import { sequelize } from '../db';
import { MedicalRecord, Patient, Role, User, PrivacyConsent } from '../models';
import { audit } from '../services/audit';
import { getSetting } from '../services/settings';
import { asyncHandler, HttpError, parse } from '../utils/http';
import { hashPassword, passwordProblems } from '../utils/password';
import { demographics, generateMrn } from './patients';
import rateLimit from 'express-rate-limit';
import { isTest } from '../config';

export const portalRouter = Router();
const limiter = rateLimit({ windowMs: 60 * 60_000, limit: isTest ? 10_000 : 10 });

/**
 * F-025 patient portal self-registration.
 * - New patients: creates a patient record (with MRN) and a portal account.
 * - Existing patients: link by MRN + date of birth + last name so the portal shows their real chart.
 */
portalRouter.post('/register', limiter, asyncHandler(async (req, res) => {
  if (!(await getSetting<boolean>('portal.self_registration_enabled'))) throw new HttpError(403, 'Online registration is turned off. Please register at the front desk.');
  const body = parse(z.object({
    email: z.string().trim().toLowerCase().email(), password: z.string(),
    existing: z.object({ mrn: z.string().regex(/^\d{8}$/), date_of_birth: z.string(), last_name: z.string().min(1) }).optional(),
    patient: demographics.pick({ full_name: true, date_of_birth: true, gender: true, phone: true, address_line1: true, city: true, state: true, zip: true }).optional(),
    accept_terms: z.literal(true, { message: 'You must accept the privacy notice' }),
  }), req.body);
  const problems = passwordProblems(body.password);
  if (problems.length) throw new HttpError(400, 'Password does not meet the rules', { password: problems });
  if (await User.count({ where: { [Op.or]: [{ email: body.email }, { username: body.email }] } })) throw new HttpError(409, 'An account with this email already exists. Try signing in or resetting your password.');
  const role: any = await Role.findOne({ where: { code: 'patient' } });

  const result = await sequelize.transaction(async (t) => {
    let patient: any;
    if (body.existing) {
      patient = await Patient.findOne({ where: { mrn: body.existing.mrn, date_of_birth: body.existing.date_of_birth }, transaction: t });
      const last = String(patient?.full_name ?? '').trim().split(/\s+/).slice(-1)[0]?.toLowerCase();
      if (!patient || last !== body.existing.last_name.trim().toLowerCase()) throw new HttpError(400, 'We could not match those details to a patient record. Please check them or contact the front desk.');
      if (patient.user_id) throw new HttpError(409, 'This patient already has a portal account.');
    } else {
      if (!body.patient) throw new HttpError(400, 'Enter your details');
      patient = await Patient.create({ ...body.patient, email: body.email, mrn: await generateMrn(t), category: 'OPD' }, { transaction: t });
      await MedicalRecord.create({ patient_id: patient.patient_id }, { transaction: t });
    }
    const user: any = await User.create({ username: body.email, email: body.email, full_name: patient.full_name, role_id: role.role_id,
      password_hash: await hashPassword(body.password), password_changed_at: new Date(), status: 'active', phone: patient.phone }, { transaction: t });
    await patient.update({ user_id: user.user_id }, { transaction: t });
    // F-082: accepting the privacy notice at sign-up is recorded as a consent event.
    await PrivacyConsent.create({ patient_id: patient.patient_id, consent_type: 'hipaa_npp', is_granted: true, recorded_at: new Date(), recorded_by: user.user_id, notes: 'Accepted during portal sign-up' }, { transaction: t });
    return { user, patient };
  });
  await audit(req, { userId: result.user.user_id, action: 'PORTAL_SELF_REGISTERED', entityType: 'Patient', entityId: result.patient.patient_id, patientId: result.patient.patient_id, details: { linked_existing: !!body.existing } });
  res.status(201).json({ ok: true, mrn: result.patient.mrn });
}));

portalRouter.get('/config', asyncHandler(async (_req, res) => {
  res.json({ self_registration_enabled: await getSetting('portal.self_registration_enabled'), facility: await getSetting('facility.name') });
}));

/** The signed-in patient's own chart summary. */
import { authenticate } from '../middleware/auth';
import { EmergencyContact, PatientAllergy, PatientInsurance } from '../models';
portalRouter.get('/me', authenticate, asyncHandler(async (req, res) => {
  if (!req.user!.patient_id) throw new HttpError(404, 'No patient record is linked to this account');
  const p: any = await Patient.findByPk(req.user!.patient_id, { attributes: { exclude: ['ssn_enc'] }, include: [PatientAllergy, PatientInsurance, EmergencyContact] });
  await audit(req, { action: 'PORTAL_RECORD_VIEWED', entityType: 'Patient', entityId: p.patient_id, patientId: p.patient_id });
  res.json(p);
}));
