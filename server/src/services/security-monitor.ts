import { Op } from 'sequelize';
import { sequelize } from '../db';
import { SecurityAlert } from '../models';
import { getSetting } from './settings';
import { notifySecurityEvent } from './security-alerts';
import { utcToLocal } from '../utils/time';

/**
 * F-085 / UC-21: detects suspicious access patterns in the audit trail and raises alerts for admin review.
 * Rules (thresholds are system settings):
 *  - mass_access     one staff user opening many different patient records within an hour
 *  - after_hours     staff opening patient records outside business hours
 *  - failed_logins   many failed sign-ins from one IP address within 15 minutes
 *  - bulk_export     many exports / printouts of records or reports by one user within an hour
 *  - access_denied   one user repeatedly refused access within an hour
 * Each alert is stored once (dedupe key) and sent to admins in real time.
 */
type Found = { rule: string; severity: 'low' | 'medium' | 'high'; user_id?: number | null; ip?: string | null; summary: string; details: any; key: string };

const q = (sql: string, replacements: Record<string, unknown>) => sequelize.query(sql, { replacements, type: 'SELECT' as any }) as Promise<any[]>;
const STAFF_ACCESS = `FROM audit_log a JOIN "user" u ON u.user_id = a.user_id JOIN role r ON r.role_id = u.role_id WHERE r.code <> 'patient'`;
const hourKey = (d: Date) => d.toISOString().slice(0, 13);

export async function scanSuspiciousAccess(now = new Date()) {
  const hourAgo = new Date(now.getTime() - 3_600_000);
  const found: Found[] = [];

  const maxPatients = await getSetting<number>('security.max_patients_per_hour');
  for (const r of await q(`SELECT a.user_id, u.username, COUNT(DISTINCT a.patient_id)::int AS n ${STAFF_ACCESS} AND a.patient_id IS NOT NULL AND a.created_at > :since AND a.created_at <= :now GROUP BY a.user_id, u.username HAVING COUNT(DISTINCT a.patient_id) > :max`,
    { since: hourAgo, now, max: maxPatients })) {
    found.push({ rule: 'mass_access', severity: 'high', user_id: r.user_id, summary: `${r.username} opened ${r.n} different patient records in the last hour (limit ${maxPatients}).`, details: { patients: r.n, limit: maxPatients }, key: `mass_access:${r.user_id}:${hourKey(now)}` });
  }

  const hours = await getSetting<{ start: string; end: string }>('security.business_hours');
  const tz = await getSetting<string>('facility.timezone');
  const perUserDay = new Map<string, { user_id: number; username: string; date: string; patients: Set<number>; first: string }>();
  for (const r of await q(`SELECT a.user_id, u.username, a.patient_id, a.created_at ${STAFF_ACCESS} AND a.patient_id IS NOT NULL AND a.created_at > :since AND a.created_at <= :now`, { since: hourAgo, now })) {
    const { date, time } = utcToLocal(new Date(r.created_at), tz);
    if (time >= hours.start && time < hours.end) continue;
    const k = `${r.user_id}:${date}`;
    const e = perUserDay.get(k) ?? { user_id: r.user_id, username: r.username, date, patients: new Set<number>(), first: time };
    e.patients.add(Number(r.patient_id)); if (time < e.first) e.first = time;
    perUserDay.set(k, e);
  }
  for (const e of perUserDay.values()) {
    found.push({ rule: 'after_hours', severity: 'low', user_id: e.user_id, summary: `${e.username} opened ${e.patients.size} patient record(s) outside business hours (${hours.start}–${hours.end}) on ${e.date}.`, details: { date: e.date, patients: [...e.patients], first_time: e.first }, key: `after_hours:${e.user_id}:${e.date}` });
  }

  const maxFails = await getSetting<number>('security.failed_logins_per_ip');
  for (const r of await q(`SELECT ip_address, COUNT(*)::int AS n, COUNT(DISTINCT COALESCE(details->>'identifier', user_id::text))::int AS accounts FROM audit_log WHERE action IN ('LOGIN_FAILED','LOGIN_BLOCKED') AND created_at > :since AND created_at <= :now AND ip_address IS NOT NULL GROUP BY ip_address HAVING COUNT(*) >= :max`,
    { since: new Date(now.getTime() - 15 * 60_000), now, max: maxFails })) {
    found.push({ rule: 'failed_logins', severity: 'high', ip: r.ip_address, summary: `${r.n} failed sign-ins from ${r.ip_address} in 15 minutes, against ${r.accounts} account(s).`, details: { attempts: r.n, accounts: r.accounts }, key: `failed_logins:${r.ip_address}:${hourKey(now)}` });
  }

  const maxExports = await getSetting<number>('security.max_exports_per_hour');
  for (const r of await q(`SELECT a.user_id, u.username, COUNT(*)::int AS n FROM audit_log a JOIN "user" u ON u.user_id = a.user_id WHERE (a.action LIKE '%EXPORT%' OR a.action LIKE '%PRINTED%' OR a.action LIKE 'REPORT_%') AND a.created_at > :since AND a.created_at <= :now GROUP BY a.user_id, u.username HAVING COUNT(*) > :max`,
    { since: hourAgo, now, max: maxExports })) {
    found.push({ rule: 'bulk_export', severity: 'medium', user_id: r.user_id, summary: `${r.username} exported or printed ${r.n} records/reports in the last hour (limit ${maxExports}).`, details: { exports: r.n, limit: maxExports }, key: `bulk_export:${r.user_id}:${hourKey(now)}` });
  }

  const maxDenied = await getSetting<number>('security.max_denied_per_hour');
  for (const r of await q(`SELECT a.user_id, u.username, COUNT(*)::int AS n FROM audit_log a JOIN "user" u ON u.user_id = a.user_id WHERE a.success = false AND a.details->>'status' = '403' AND a.created_at > :since AND a.created_at <= :now GROUP BY a.user_id, u.username HAVING COUNT(*) >= :max`,
    { since: hourAgo, now, max: maxDenied })) {
    found.push({ rule: 'access_denied', severity: 'medium', user_id: r.user_id, summary: `${r.username} was refused access ${r.n} times in the last hour.`, details: { denied: r.n }, key: `access_denied:${r.user_id}:${hourKey(now)}` });
  }

  const created: any[] = [];
  for (const f of found) {
    if (await SecurityAlert.findOne({ where: { dedupe_key: f.key } })) continue;
    // A rolling window can straddle two hour buckets: skip if the same rule fired for the same subject in the last hour.
    if (f.rule !== 'after_hours') {
      const recent = await SecurityAlert.findOne({ where: { rule: f.rule, created_at: { [Op.gt]: hourAgo }, ...(f.user_id ? { user_id: f.user_id } : { ip_address: f.ip }) } });
      if (recent) continue;
    }
    const a: any = await SecurityAlert.create({ rule: f.rule, severity: f.severity, user_id: f.user_id ?? null, ip_address: f.ip ?? null, summary: f.summary, details: f.details, dedupe_key: f.key });
    created.push(a);
    if (f.severity !== 'low') await notifySecurityEvent(`Security alert: ${f.summary}`);
  }
  return { checked: found.length, created: created.length };
}
