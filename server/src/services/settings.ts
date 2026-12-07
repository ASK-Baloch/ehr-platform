import { SystemSetting } from '../models';

export const DEFAULT_SETTINGS: Record<string, { value: unknown; description: string }> = {
  'facility.name': { value: 'General Hospital', description: 'Facility name shown on cards, receipts and reports' },
  'facility.address': { value: '', description: 'Facility address for printed documents' },
  'facility.timezone': { value: 'America/New_York', description: 'Facility time zone (IANA name) for schedules and reports' },
  'facility.npi': { value: '', description: 'Facility (Type 2) NPI for claims' },
  'facility.tax_id': { value: '', description: 'Facility EIN for claims' },
  'security.ip_allowlist': { value: [], description: 'If not empty, only these IPs/CIDRs may sign in (F-081). Example: 10.0.0.0/8' },
  'security.require_mfa_for_staff': { value: false, description: 'Require 2FA for all staff accounts (F-006)' },
  'portal.self_registration_enabled': { value: true, description: 'Allow patients to create portal accounts (F-025)' },
  'billing.default_tax_percent': { value: 0, description: 'Default tax % (sales tax or GST) on taxable items (F-066)' },
  'billing.currency': { value: 'USD', description: 'Billing currency: USD (United States) or PKR (Pakistan)' },
  'billing.tax_label': { value: 'Sales tax', description: 'Name of the tax on bills and reports: "Sales tax" (US) or "GST" (Pakistan, FBR) (F-075)' },
  'billing.tax_registration_number': { value: '', description: 'Tax registration shown on invoices, e.g. NTN/STRN for GST in Pakistan (F-068, F-075)' },
  'compliance.frameworks': { value: ['HIPAA'], description: 'Regulations the compliance report checks against: HIPAA and/or PK (Pakistan) (F-084)' },
  'billing.fee_schedule': { value: [], description: 'Service price list (CPT codes). Empty uses the built-in default schedule.' },
  'billing.reminder_interval_days': { value: 7, description: 'Days between payment reminders for overdue invoices (F-072)' },
  'billing.payment_terms_days': { value: 30, description: 'Days until an invoice is due (F-072)' },
  'retention.audit_log_years': { value: 7, description: 'Audit log retention in years (spec 2.4.2; HIPAA minimum 6)' },
  'retention.session_log_years': { value: 1, description: 'Session log retention (spec 2.4.2)' },
  'retention.backup_days': { value: 30, description: 'Backup retention (spec 2.4.2, N-012)' },
  'appointments.reminder_hours_before': { value: 24, description: 'When to send appointment reminders (F-043)' },
  'lab.duplicate_window_hours': { value: 24, description: 'Warn when the same test is re-ordered for a patient within this many hours (UC-12)' },
  'pharmacy.expiry_warning_days': { value: 90, description: 'Batches expiring within this many days are flagged (F-062)' },
  'pharmacy.block_expired_dispense': { value: true, description: 'Block dispensing from expired batches; if off, warn only (UC-15 alt 2)' },
  'security.max_patients_per_hour': { value: 40, description: 'Alert when one user opens more than this many different patient records in an hour (F-085)' },
  'security.business_hours': { value: { start: '06:00', end: '22:00' }, description: 'Staff access to patient records outside these hours (facility time) raises an after-hours alert (F-085)' },
  'security.failed_logins_per_ip': { value: 10, description: 'Alert when one IP address has this many failed sign-ins within 15 minutes (F-085)' },
  'security.max_exports_per_hour': { value: 10, description: 'Alert when one user exports more than this many records or reports in an hour (F-085)' },
  'security.max_denied_per_hour': { value: 5, description: 'Alert when one user is denied access this many times in an hour (F-085)' },
  'backup.enabled': { value: true, description: 'Run the automatic daily database backup (F-079, N-012)' },
  'backup.hour': { value: 2, description: 'Hour of day (facility time, 0-23) for the daily backup' },
  'notifications.max_delivery_attempts': { value: 3, description: 'Retries for failed SMS/email deliveries (UC-22)' },
  'followup.reminder_days_before': { value: 7, description: 'Remind patients to book a requested follow-up this many days before it is due (1.5.6)' },
  'appointments.avg_consult_minutes': { value: 15, description: 'Used for estimated wait times (F-050)' },
};

const cache = new Map<string, unknown>();

export async function getSetting<T = unknown>(key: string): Promise<T> {
  if (cache.has(key)) return cache.get(key) as T;
  const row: any = await SystemSetting.findByPk(key);
  const value = row ? row.value : DEFAULT_SETTINGS[key]?.value;
  cache.set(key, value);
  return value as T;
}

export async function setSetting(key: string, value: unknown) {
  await SystemSetting.upsert({ key, value, description: DEFAULT_SETTINGS[key]?.description ?? null });
  cache.set(key, value);
}

export function clearSettingsCache() { cache.clear(); }
