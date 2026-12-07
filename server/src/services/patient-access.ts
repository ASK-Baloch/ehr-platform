import { Request } from 'express';
import { Patient } from '../models';
import { HttpError } from '../utils/http';

/**
 * Loads a patient the caller may see: staff with patients.view, or the patient themself through the portal.
 * Returns the patient row; throws 404/403 otherwise.
 */
export async function loadAccessiblePatient(req: Request, id: string | number, opts: { include?: any[] } = {}) {
  const p: any = await Patient.findByPk(id, { include: opts.include });
  if (!p) throw new HttpError(404, 'Patient not found');
  const u = req.user!;
  if (u.permissions.has('patients.view')) return p;
  if (u.permissions.has('portal.self') && u.patient_id === Number(p.patient_id)) return p;
  throw new HttpError(403, 'You do not have access to this patient');
}

export const isSelfPatient = (req: Request, patientId: number | string) => req.user?.role === 'patient' && req.user.patient_id === Number(patientId);
