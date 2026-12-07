import { Op } from 'sequelize';
import { AuditLog, Notification, OutboundMessage, PasswordResetToken, Session } from '../models';
import { getSetting } from './settings';
import { pruneBackups } from './backup';

const yearsAgo = (now: Date, years: number) => { const d = new Date(now); d.setUTCFullYear(d.getUTCFullYear() - years); return d; };

/** Rows each retention rule would delete right now (shown before an admin runs it). */
export async function retentionPreview(now = new Date()) {
  const auditYears = await getSetting<number>('retention.audit_log_years');
  const sessionYears = await getSetting<number>('retention.session_log_years');
  return {
    policy: {
      patient_records: 'permanent',
      audit_log_years: auditYears,
      session_log_years: sessionYears,
      backup_days: await getSetting<number>('retention.backup_days'),
    },
    eligible: {
      audit_logs: await AuditLog.count({ where: { created_at: { [Op.lt]: yearsAgo(now, auditYears) } } }),
      sessions: await Session.count({ where: { created_at: { [Op.lt]: yearsAgo(now, sessionYears) } } }),
      reset_tokens: await PasswordResetToken.count({ where: { expires_at: { [Op.lt]: new Date(now.getTime() - 30 * 86_400_000) } } }),
    },
  };
}

/**
 * F-083 / spec 2.4.2: applies the configured retention policy.
 * Patient records are permanent and never touched. Audit logs (7 years), session logs (1 year) and
 * backup files (30 days) are removed once past their period. Message logs follow the session period.
 */
export async function runRetention(now = new Date()) {
  const auditYears = await getSetting<number>('retention.audit_log_years');
  const sessionYears = await getSetting<number>('retention.session_log_years');
  if (!(auditYears >= 6)) throw new Error('Audit log retention must be at least 6 years (HIPAA 45 CFR 164.316)');
  const sessionCut = yearsAgo(now, sessionYears);
  const result = {
    audit_logs: await AuditLog.destroy({ where: { created_at: { [Op.lt]: yearsAgo(now, auditYears) } } }),
    sessions: await Session.destroy({ where: { created_at: { [Op.lt]: sessionCut } } }),
    reset_tokens: await PasswordResetToken.destroy({ where: { expires_at: { [Op.lt]: new Date(now.getTime() - 30 * 86_400_000) } } }),
    outbound_messages: await OutboundMessage.destroy({ where: { created_at: { [Op.lt]: sessionCut } } }),
    notifications: await Notification.destroy({ where: { created_at: { [Op.lt]: sessionCut }, is_read: true } }),
    backups: await pruneBackups(now),
  };
  await AuditLog.create({ user_id: null, action: 'RETENTION_APPLIED', entity_type: 'System', success: true, details: result });
  return result;
}
