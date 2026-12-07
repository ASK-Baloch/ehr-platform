import { PrivacyConsent } from '../models';

/**
 * Privacy consent categories (F-082, UC-20). US / HIPAA oriented.
 * `defaultGranted` is what applies when the patient has never recorded a choice:
 * HIPAA permits treatment, payment and operations communications without written consent,
 * so reminders default to allowed, while optional uses (HIE sharing, research, marketing) default to not granted.
 */
export const CONSENT_TYPES = [
  { code: 'treatment', label: 'Consent to treatment', defaultGranted: false, required: true },
  { code: 'hipaa_npp', label: 'Received Notice of Privacy Practices', defaultGranted: false, required: true },
  { code: 'sms_communication', label: 'Text message reminders and notices', defaultGranted: true, required: false },
  { code: 'email_communication', label: 'Email reminders and notices', defaultGranted: true, required: false },
  { code: 'family_disclosure', label: 'Share information with emergency contacts and family', defaultGranted: false, required: false },
  { code: 'hie_sharing', label: 'Share records electronically with other providers (FHIR / HIE)', defaultGranted: false, required: false },
  { code: 'research', label: 'Include de-identified data in research and analytics', defaultGranted: true, required: false },
  { code: 'marketing', label: 'Marketing and fundraising communications', defaultGranted: false, required: false },
] as const;
export type ConsentCode = (typeof CONSENT_TYPES)[number]['code'];
export const CONSENT_CODES = CONSENT_TYPES.map((c) => c.code) as [ConsentCode, ...ConsentCode[]];

/** Latest recorded consent row per type for one patient (expired grants count as not granted). */
export async function currentConsents(patientId: number | string, now = new Date()) {
  const rows: any[] = await PrivacyConsent.findAll({ where: { patient_id: patientId }, order: [['recorded_at', 'DESC'], ['consent_id', 'DESC']] });
  const latest = new Map<string, any>();
  for (const r of rows) if (!latest.has(r.consent_type)) latest.set(r.consent_type, r);
  return CONSENT_TYPES.map((t) => {
    const r = latest.get(t.code);
    const expired = !!(r?.expires_at && new Date(r.expires_at) <= now);
    const granted = r ? r.is_granted && !expired : t.defaultGranted;
    return { ...t, granted, recorded: !!r, expired, record: r ?? null };
  });
}

/** Can this patient's data be used for `type`? Used by reminders, FHIR export and de-identified extracts. */
export async function consentAllows(patientId: number | string, type: ConsentCode) {
  const all = await currentConsents(patientId);
  return all.find((c) => c.code === type)!.granted;
}

/** Patients who have explicitly withdrawn (latest record is a refusal) one consent type. */
export async function patientsWithdrawn(type: ConsentCode): Promise<Set<number>> {
  const rows: any[] = await PrivacyConsent.sequelize!.query(
    `SELECT DISTINCT ON (patient_id) patient_id, is_granted FROM privacy_consent WHERE consent_type = :type ORDER BY patient_id, recorded_at DESC, consent_id DESC`,
    { replacements: { type }, type: 'SELECT' as any },
  );
  return new Set(rows.filter((r) => !r.is_granted).map((r) => Number(r.patient_id)));
}
