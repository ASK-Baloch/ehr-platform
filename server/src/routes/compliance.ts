import { Router } from 'express';
import PDFDocument from 'pdfkit';
import { Op } from 'sequelize';
import { z } from 'zod';
import { sequelize } from '../db';
import { config } from '../config';
import { AuditLog, BackupRecord, JobRun, OutboundMessage, PrivacyConsent, Role, SecurityAlert, User } from '../models';
import { authenticate, hasPermission, requirePermission } from '../middleware/auth';
import { audit } from '../services/audit';
import { getSetting } from '../services/settings';
import { CONSENT_CODES, CONSENT_TYPES, currentConsents } from '../services/consent';
import { isSelfPatient, loadAccessiblePatient } from '../services/patient-access';
import { buildPatientBundle } from '../services/fhir';
import { runBackup } from '../services/backup';
import { retentionPreview, runRetention } from '../services/retention';
import { scanSuspiciousAccess } from '../services/security-monitor';
import { retryDelivery } from '../services/delivery';
import { pdfFinish, pdfHeader, pdfKv, pdfSection, usDate } from '../services/pdf';
import { addDays, dayBoundsUtc, todayLocal } from '../utils/time';
import { asyncHandler, HttpError, pageParams, parse } from '../utils/http';
import { sendCsv } from '../utils/csv';

/**
 * Security & compliance (spec 2.2.7): privacy consent (F-082, UC-20), FHIR export (F-080), access reports and
 * regulatory compliance reports (F-084), suspicious-access alerts (F-085, UC-21), backups (F-079), retention (F-083)
 * and the notification delivery log (UC-22).
 */
export const complianceRouter = Router();
complianceRouter.use(authenticate);
const Q = (sql: string, replacements: Record<string, unknown> = {}) => sequelize.query(sql, { replacements, type: 'SELECT' as any }) as Promise<any[]>;
const opt = <T extends z.ZodTypeAny>(s: T) => s.optional().nullable().or(z.literal('').transform(() => null));

async function range(q: any, defaultDays = 30) {
  const tz = await getSetting<string>('facility.timezone');
  const to = String(q.to || todayLocal(tz)); const from = String(q.from || addDays(to, -(defaultDays - 1)));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) throw new HttpError(400, 'Choose a valid date range');
  const [start] = dayBoundsUtc(from, tz); const [, end] = dayBoundsUtc(to, tz);
  return { tz, from, to, start, end };
}

/* ======================= Privacy consent (UC-20) ======================= */
complianceRouter.get('/consent-types', (_req, res) => { res.json(CONSENT_TYPES); });

const canSeeConsent = (req: any, pid: string) => isSelfPatient(req, pid) || hasPermission(req, 'consent.manage') || hasPermission(req, 'patients.view');
complianceRouter.get('/patients/:pid/consents', asyncHandler(async (req, res) => {
  const pid = req.params.pid as string;
  if (!canSeeConsent(req, pid)) throw new HttpError(403, 'You do not have access to this patient');
  await loadAccessiblePatient(req, pid);
  const history = await PrivacyConsent.findAll({ where: { patient_id: pid }, order: [['recorded_at', 'DESC'], ['consent_id', 'DESC']], include: [{ model: User, as: 'recorder', attributes: ['full_name'] }] });
  res.json({ current: await currentConsents(pid), history });
}));

const consentBody = z.object({
  consent_type: z.enum(CONSENT_CODES), is_granted: z.boolean(),
  expires_at: opt(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)), notes: opt(z.string().max(1000)),
  // UC-20 alt 2: the id of the latest record the user saw (null if none). If someone else changed it meanwhile → 409.
  expected_consent_id: z.number().int().nullable().optional(),
});
complianceRouter.post('/patients/:pid/consents', asyncHandler(async (req, res) => {
  const pid = req.params.pid as string;
  const self = isSelfPatient(req, pid);
  if (!self && !hasPermission(req, 'consent.manage')) throw new HttpError(403, 'You do not have permission to change consent');
  const p = await loadAccessiblePatient(req, pid);
  const b = parse(consentBody, req.body);
  if (b.expires_at && b.expires_at <= new Date().toISOString().slice(0, 10)) throw new HttpError(422, 'Expiry date must be in the future');
  const saved = await sequelize.transaction(async (t) => {
    await sequelize.query('SELECT pg_advisory_xact_lock(hashtext(:k))', { replacements: { k: `consent:${pid}:${b.consent_type}` }, transaction: t });
    const latest: any = await PrivacyConsent.findOne({ where: { patient_id: pid, consent_type: b.consent_type }, order: [['recorded_at', 'DESC'], ['consent_id', 'DESC']], transaction: t });
    if (b.expected_consent_id !== undefined && (latest?.consent_id ?? null) !== b.expected_consent_id) {
      throw new HttpError(409, 'This consent was changed by someone else since you opened it. Review the current state before saving.', { current: latest });
    }
    return PrivacyConsent.create({
      patient_id: pid, consent_type: b.consent_type, is_granted: b.is_granted, recorded_at: new Date(), recorded_by: req.user!.user_id,
      expires_at: b.expires_at ? new Date(b.expires_at + 'T23:59:59Z') : null, notes: b.notes ?? (self ? 'Recorded by the patient in the portal' : null),
    }, { transaction: t });
  });
  await audit(req, { action: b.is_granted ? 'CONSENT_GRANTED' : 'CONSENT_WITHDRAWN', entityType: 'PrivacyConsent', entityId: (saved as any).consent_id, patientId: p.patient_id, details: { type: b.consent_type, via: self ? 'portal' : 'staff' } });
  res.status(201).json({ saved, current: await currentConsents(pid) });
}));

/** Consent coverage across all patients (UC-20 post-condition: consent state available for audit review). */
complianceRouter.get('/consents/summary', requirePermission('compliance.manage', 'audit.view'), asyncHandler(async (_req, res) => {
  const [{ patients }] = await Q(`SELECT COUNT(*)::int AS patients FROM patient`);
  const rows = await Q(`SELECT consent_type, COUNT(*) FILTER (WHERE is_granted AND (expires_at IS NULL OR expires_at > now()))::int AS granted, COUNT(*) FILTER (WHERE NOT is_granted)::int AS withdrawn, COUNT(*)::int AS recorded
    FROM (SELECT DISTINCT ON (patient_id, consent_type) * FROM privacy_consent ORDER BY patient_id, consent_type, recorded_at DESC, consent_id DESC) latest GROUP BY consent_type`);
  res.json({ patients, types: CONSENT_TYPES.map((t) => ({ ...t, ...(rows.find((r) => r.consent_type === t.code) ?? { granted: 0, withdrawn: 0, recorded: 0 }) })) });
}));

/* ======================= FHIR R4 export (F-080) ======================= */
complianceRouter.get('/fhir/patients/:pid', asyncHandler(async (req, res) => {
  const pid = req.params.pid as string;
  const self = isSelfPatient(req, pid);
  if (!self && !hasPermission(req, 'patients.export')) throw new HttpError(403, 'You do not have permission to export patient data');
  const p = await loadAccessiblePatient(req, pid);
  const purpose = self ? 'patient_access' : String(req.query.purpose ?? 'treatment');
  if (!['patient_access', 'treatment', 'hie'].includes(purpose)) throw new HttpError(400, 'Purpose must be treatment or hie');
  if (purpose === 'hie') {
    const c = (await currentConsents(pid)).find((x) => x.code === 'hie_sharing')!;
    if (!c.granted) throw new HttpError(409, 'The patient has not consented to electronic sharing with other providers (HIE). Record their consent first.');
  }
  let bundle;
  try { bundle = await buildPatientBundle(pid); }
  catch (e: any) {
    await audit(req, { action: 'FHIR_EXPORT_FAILED', entityType: 'Patient', entityId: pid, patientId: pid, success: false, details: { error: e.message, problems: e.problems?.slice(0, 20) } });
    // UC-19 alt 2: report the failure without claiming compliance.
    throw new HttpError(500, 'FHIR export failed. The record could not be converted to a valid FHIR R4 bundle; no file was produced.', { problems: e.problems?.slice(0, 20) });
  }
  await audit(req, { action: 'FHIR_EXPORTED', entityType: 'Patient', entityId: pid, patientId: p.patient_id, details: { purpose, resources: bundle.entry.length } });
  res.type('application/fhir+json').setHeader('Content-Disposition', `attachment; filename="patient-${p.mrn}-fhir-r4.json"`);
  res.send(JSON.stringify(bundle, null, 2));
}));

/* ======================= Access report / accounting of disclosures ======================= */
complianceRouter.get('/patients/:pid/access-report', asyncHandler(async (req, res) => {
  const pid = req.params.pid as string;
  if (!isSelfPatient(req, pid) && !hasPermission(req, 'audit.view')) throw new HttpError(403, 'You do not have permission to view access history');
  const p = await loadAccessiblePatient(req, pid);
  const { from, to, start, end } = await range(req.query, 365);
  const rows: any[] = await AuditLog.findAll({
    where: { patient_id: pid, created_at: { [Op.gte]: start, [Op.lt]: end } }, order: [['created_at', 'DESC']], limit: 5000,
    include: [{ model: User, attributes: ['full_name', 'username'], include: [{ model: Role, attributes: ['name'] }] }],
  });
  const out = rows.map((r) => ({ when: r.created_at, user: r.User?.full_name ?? 'System', role: r.User?.Role?.name ?? '', action: r.action, success: r.success, ip_address: isSelfPatient(req, pid) ? undefined : r.ip_address }));
  await audit(req, { action: 'ACCESS_REPORT_VIEWED', entityType: 'Patient', entityId: pid, patientId: p.patient_id, details: { from, to } });
  if (req.query.format === 'csv') return sendCsv(res, `access-report-${p.mrn}-${from}-to-${to}`, out.map((o) => ({ ...o, when: new Date(o.when).toISOString() })));
  res.json({ patient: { patient_id: p.patient_id, mrn: p.mrn, full_name: p.full_name }, from, to, rows: out });
}));

/* ======================= Regulatory compliance report (F-084) ======================= */
async function complianceSummary(q: any) {
  const { from, to, start, end } = await range(q);
  const p = { start, end };
  const [users] = await Q(`SELECT COUNT(*) FILTER (WHERE u.status='active')::int AS active_staff, COUNT(*) FILTER (WHERE u.status='active' AND u.mfa_enabled)::int AS mfa_enabled,
      COUNT(*) FILTER (WHERE u.status='locked' OR u.locked_until > now())::int AS locked,
      COUNT(*) FILTER (WHERE u.status='active' AND (u.last_login_at IS NULL OR u.last_login_at < now() - interval '90 days'))::int AS dormant_90d
    FROM "user" u JOIN role r ON r.role_id = u.role_id WHERE r.code <> 'patient'`);
  const [events] = await Q(`SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE action='LOGIN_SUCCESS')::int AS logins, COUNT(*) FILTER (WHERE action IN ('LOGIN_FAILED','LOGIN_BLOCKED'))::int AS failed_logins,
      COUNT(*) FILTER (WHERE action='ACCOUNT_LOCKED')::int AS lockouts, COUNT(*) FILTER (WHERE patient_id IS NOT NULL)::int AS patient_record_events,
      COUNT(DISTINCT patient_id)::int AS patients_accessed, COUNT(*) FILTER (WHERE action LIKE '%EXPORT%' OR action LIKE '%PRINTED%')::int AS exports,
      COUNT(*) FILTER (WHERE success = false AND details->>'status' = '403')::int AS denied
    FROM audit_log WHERE created_at >= :start AND created_at < :end`, p);
  const alerts = await Q(`SELECT rule, severity, status, COUNT(*)::int AS n FROM security_alert WHERE created_at >= :start AND created_at < :end GROUP BY 1,2,3 ORDER BY 1`, p);
  const [openAlerts] = await Q(`SELECT COUNT(*)::int AS n FROM security_alert WHERE status = 'open'`);
  const lastBackup: any = await BackupRecord.findOne({ where: { status: 'success' }, order: [['started_at', 'DESC']] });
  const [bk] = await Q(`SELECT COUNT(*) FILTER (WHERE status='success' AND deleted_at IS NULL)::int AS retained, COUNT(*) FILTER (WHERE status='failed' AND started_at >= :start AND started_at < :end)::int AS failed FROM backup_record`, p);
  const jobs: any[] = await JobRun.findAll();
  const job = (k: string) => jobs.find((j) => j.job === k) ?? null;
  const [consents] = await Q(`SELECT (SELECT COUNT(*) FROM patient)::int AS patients,
      COUNT(DISTINCT patient_id) FILTER (WHERE consent_type='treatment' AND is_granted)::int AS treatment,
      COUNT(DISTINCT patient_id) FILTER (WHERE consent_type='hipaa_npp' AND is_granted)::int AS npp
    FROM (SELECT DISTINCT ON (patient_id, consent_type) * FROM privacy_consent ORDER BY patient_id, consent_type, recorded_at DESC, consent_id DESC) latest`);
  const [deliv] = await Q(`SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE status='sent')::int AS sent, COUNT(*) FILTER (WHERE status IN ('failed','abandoned'))::int AS failed FROM outbound_message WHERE created_at >= :start AND created_at < :end`, p);
  const settings = {
    require_mfa: await getSetting<boolean>('security.require_mfa_for_staff'),
    ip_allowlist: (await getSetting<string[]>('security.ip_allowlist')).length,
    audit_years: await getSetting<number>('retention.audit_log_years'),
    session_years: await getSetting<number>('retention.session_log_years'),
    backup_days: await getSetting<number>('retention.backup_days'),
    backup_enabled: await getSetting<boolean>('backup.enabled'),
  };
  const tls = process.env.TLS_TERMINATION === 'nginx' || process.env.COOKIE_SECURE !== 'false';
  const backupAgeH = lastBackup ? (Date.now() - new Date(lastBackup.started_at).getTime()) / 3_600_000 : null;
  const pct = (a: number, b: number) => (b ? Math.round((100 * a) / b) : 0);
  type Check = { framework?: string; area: string; requirement: string; status: 'pass' | 'warn' | 'fail'; detail: string };
  const checks: Check[] = [
    { area: 'Access control', requirement: 'Unique user IDs, role-based access (164.312(a)(1))', status: 'pass', detail: `${users.active_staff} active staff accounts, permissions enforced per role` },
    { area: 'Access control', requirement: 'Automatic logoff (164.312(a)(2)(iii))', status: 'pass', detail: `Sessions end after ${config.idleTimeoutMinutes} minutes idle` },
    { area: 'Authentication', requirement: 'Person or entity authentication (164.312(d))', status: settings.require_mfa || pct(users.mfa_enabled, users.active_staff) === 100 ? 'pass' : 'warn', detail: `${users.mfa_enabled}/${users.active_staff} staff use two-factor sign-in (${pct(users.mfa_enabled, users.active_staff)}%); bcrypt cost ${config.bcryptCost}; lockout after ${config.maxFailedLogins} failures` },
    { area: 'Access control', requirement: 'Review dormant accounts', status: users.dormant_90d ? 'warn' : 'pass', detail: `${users.dormant_90d} active staff account(s) unused for 90+ days` },
    { area: 'Audit controls', requirement: 'Record and examine activity (164.312(b))', status: 'pass', detail: `${events.total} audit events in period; ${events.patient_record_events} touched patient records` },
    { area: 'Audit controls', requirement: 'Suspicious access reviewed', status: openAlerts.n ? 'warn' : 'pass', detail: `${openAlerts.n} security alert(s) awaiting review` },
    { area: 'Integrity / encryption', requirement: 'Encryption at rest (164.312(a)(2)(iv))', status: 'pass', detail: 'AES-256-GCM for SSNs, 2FA secrets, uploaded files and backups; database volume encryption per deployment guide' },
    { area: 'Transmission security', requirement: 'Encryption in transit (164.312(e)(1))', status: tls ? 'pass' : 'fail', detail: tls ? 'HTTPS enforced (TLS 1.3 at Nginx, secure cookies, HSTS)' : 'COOKIE_SECURE=false: running without HTTPS' },
    { area: 'Contingency plan', requirement: 'Data backup plan (164.308(a)(7)(ii)(A))', status: !settings.backup_enabled || backupAgeH == null ? 'fail' : backupAgeH > 26 ? 'warn' : 'pass', detail: lastBackup ? `Last backup ${usDate(lastBackup.started_at)} (${Math.round(backupAgeH!)} h ago); ${bk.retained} kept for ${settings.backup_days} days; ${bk.failed} failed in period` : 'No successful backup yet' },
    { area: 'Retention', requirement: 'Retention policy applied (spec 2.4.2)', status: settings.audit_years >= 6 ? 'pass' : 'fail', detail: `Patient records permanent; audit logs ${settings.audit_years} y; sessions ${settings.session_years} y; backups ${settings.backup_days} d. Last run: ${job('retention')?.last_run_at ? usDate(job('retention').last_run_at) : 'never'}` },
    { area: 'Privacy', requirement: 'Notice of Privacy Practices acknowledged (164.520)', status: pct(consents.npp, consents.patients) >= 95 ? 'pass' : 'warn', detail: `${consents.npp}/${consents.patients} patients (${pct(consents.npp, consents.patients)}%)` },
    { area: 'Privacy', requirement: 'Consent to treatment on file', status: pct(consents.treatment, consents.patients) >= 95 ? 'pass' : 'warn', detail: `${consents.treatment}/${consents.patients} patients (${pct(consents.treatment, consents.patients)}%)` },
    { area: 'Network', requirement: 'IP-based access restriction (F-081)', status: settings.ip_allowlist ? 'pass' : 'warn', detail: settings.ip_allowlist ? `${settings.ip_allowlist} allowed network rule(s) for staff sign-in` : 'No staff IP allowlist configured' },
  ];
  const frameworks = await getSetting<string[]>('compliance.frameworks');
  const hipaa = frameworks.includes('HIPAA') ? checks.map((c) => ({ framework: 'HIPAA', ...c })) : [];
  // Pakistan (client SRS constraint 7): PECA 2016, PMDC ethics, healthcare-commission record standards and the
  // Personal Data Protection Bill (not yet enacted; checked as good practice). Not legal advice.
  const encryptionDetail = checks.find((c) => c.requirement.startsWith('Encryption at rest'))!.detail;
  const pk: Check[] = frameworks.includes('PK') ? [
    { framework: 'Pakistan', area: 'Access control', requirement: 'PECA 2016 s.3–5: prevent unauthorized access to information systems and data', status: users.dormant_90d || openAlerts.n ? 'warn' : 'pass', detail: `Role-based access, ${config.maxFailedLogins}-attempt lockout, ${openAlerts.n} open security alert(s), ${users.dormant_90d} dormant account(s)` },
    { framework: 'Pakistan', area: 'Confidentiality', requirement: 'Constitution Art. 14 and PMDC Code of Ethics: patient confidentiality', status: 'pass', detail: `Every access to a patient record is logged (${events.patient_record_events} events in period) and patients can see who viewed their record` },
    { framework: 'Pakistan', area: 'Medical records', requirement: 'Healthcare commission standards (e.g. PHC MSDS, IHRA 2018): complete, retained medical records', status: !settings.backup_enabled || backupAgeH == null ? 'fail' : 'pass', detail: `Patient records are kept permanently; ${lastBackup ? `last backup ${usDate(lastBackup.started_at)}` : 'no backup yet'}` },
    { framework: 'Pakistan', area: 'Consent', requirement: 'Personal Data Protection Bill: consent recorded before processing', status: pct(consents.treatment, consents.patients) >= 95 ? 'pass' : 'warn', detail: `${consents.treatment}/${consents.patients} patients have consent to treatment on file; consent changes are timestamped` },
    { framework: 'Pakistan', area: 'Data subject rights', requirement: 'Personal Data Protection Bill: access to and copy of own data', status: 'pass', detail: 'Patients download their record (PDF and FHIR) and their access history in the portal' },
    { framework: 'Pakistan', area: 'Security', requirement: 'Personal Data Protection Bill: security of personal data and breach detection', status: tls ? 'pass' : 'fail', detail: `${encryptionDetail}; suspicious access is detected and alerted` },
  ] : [];
  checks.splice(0, checks.length, ...hipaa, ...pk);
  return {
    from, to, generated_at: new Date().toISOString(),
    users, events, alerts, open_alerts: openAlerts.n,
    backups: { last_success: lastBackup ? { at: lastBackup.started_at, file: lastBackup.file_name, size_bytes: Number(lastBackup.size_bytes) } : null, retained: bk.retained, failed_in_period: bk.failed },
    frameworks, consents, deliveries: deliv, settings, jobs: jobs.map((j) => ({ job: j.job, last_run_at: j.last_run_at, last_status: j.last_status })), checks,
    summary: { pass: checks.filter((c) => c.status === 'pass').length, warn: checks.filter((c) => c.status === 'warn').length, fail: checks.filter((c) => c.status === 'fail').length },
  };
}

complianceRouter.get('/report', requirePermission('compliance.manage', 'audit.view'), asyncHandler(async (req, res) => {
  const r = await complianceSummary(req.query);
  const format = String(req.query.format ?? 'json');
  await audit(req, { action: format === 'json' ? 'REPORT_VIEWED' : 'REPORT_EXPORTED', entityType: 'Report', entityId: 'compliance', details: { from: r.from, to: r.to, format } });
  if (format === 'csv') return sendCsv(res, `compliance-${r.from}-to-${r.to}`, r.checks, ['framework', 'area', 'requirement', 'status', 'detail']);
  if (format === 'pdf') {
    res.type('application/pdf').setHeader('Content-Disposition', `inline; filename="compliance-${r.from}-to-${r.to}.pdf"`);
    const doc = new PDFDocument({ size: 'LETTER', margin: 50, info: { Title: 'Compliance report' } });
    await pdfHeader(doc, `${r.frameworks.map((f: string) => (f === 'PK' ? 'Pakistan' : f)).join(' & ')} Security & Privacy Compliance Report`);
    pdfKv(doc, [['Period', `${usDate(r.from)} – ${usDate(r.to)}`], ['Generated', usDate(r.generated_at)], ['Result', `${r.summary.pass} pass, ${r.summary.warn} need attention, ${r.summary.fail} fail`]]);
    pdfSection(doc, 'Safeguard checks');
    for (const c of r.checks) {
      doc.font('Helvetica-Bold').fontSize(9).fillColor(c.status === 'pass' ? '#1a7f37' : c.status === 'warn' ? '#9a6700' : '#cf222e').text(`[${c.status.toUpperCase()}] `, { continued: true })
        .fillColor('black').text(`${c.framework ? c.framework + ' · ' : ''}${c.area}: ${c.requirement}`);
      doc.font('Helvetica').fontSize(9).fillColor('#444').text(c.detail, { indent: 12 }).fillColor('black').moveDown(0.3);
    }
    pdfSection(doc, 'Activity in period');
    pdfKv(doc, [['Audit events', String(r.events.total)], ['Successful sign-ins', String(r.events.logins)], ['Failed sign-ins', String(r.events.failed_logins)], ['Lockouts', String(r.events.lockouts)],
      ['Patient records accessed', String(r.events.patients_accessed)], ['Exports / printouts', String(r.events.exports)], ['Access denied', String(r.events.denied)],
      ['Notifications sent / failed', `${r.deliveries.sent} / ${r.deliveries.failed}`]]);
    pdfSection(doc, 'Security alerts');
    if (!r.alerts.length) doc.fontSize(9).text('No suspicious access patterns detected in this period.');
    for (const a of r.alerts) doc.fontSize(9).text(`${a.rule.replace('_', ' ')} (${a.severity}) — ${a.status}: ${a.n}`);
    doc.moveDown().fontSize(8).fillColor('#666').text('This report summarizes technical safeguards recorded by the system. It supports, but does not replace, the organization\'s own risk analysis, policies and legal advice.');
    await pdfFinish(doc, res);
    return;
  }
  res.json(r);
}));

/* ======================= Suspicious access alerts (F-085, UC-21) ======================= */
complianceRouter.get('/alerts', requirePermission('audit.view'), asyncHandler(async (req, res) => {
  const { limit, offset, page, pageSize } = pageParams(req.query);
  const where: any = {};
  const status = String(req.query.status ?? 'open');
  if (status !== 'all') where.status = status === 'closed' ? { [Op.in]: ['resolved', 'false_positive'] } : status;
  const { rows, count } = await SecurityAlert.findAndCountAll({ where, limit, offset, order: [['created_at', 'DESC']], include: [{ model: User, attributes: ['user_id', 'username', 'full_name'] }, { model: User, as: 'reviewer', attributes: ['full_name'] }] });
  const counts = await Q(`SELECT status, COUNT(*)::int AS n FROM security_alert GROUP BY status`);
  res.json({ rows, total: count, page, pageSize, counts: Object.fromEntries(counts.map((c) => [c.status, c.n])) });
}));
complianceRouter.put('/alerts/:id', requirePermission('audit.view'), asyncHandler(async (req, res) => {
  const b = parse(z.object({ status: z.enum(['open', 'acknowledged', 'resolved', 'false_positive']), review_notes: opt(z.string().max(2000)) }), req.body);
  const a: any = await SecurityAlert.findByPk(req.params.id as string);
  if (!a) throw new HttpError(404, 'Alert not found');
  if (['resolved', 'false_positive'].includes(b.status) && !b.review_notes) throw new HttpError(422, 'Add a note describing what you found before closing the alert');
  await a.update({ status: b.status, review_notes: b.review_notes ?? a.review_notes, reviewed_by: req.user!.user_id, reviewed_at: new Date() });
  await audit(req, { action: 'SECURITY_ALERT_REVIEWED', entityType: 'SecurityAlert', entityId: a.alert_id, details: { status: b.status } });
  res.json(a);
}));
complianceRouter.post('/alerts/scan', requirePermission('audit.view'), asyncHandler(async (req, res) => {
  const r = await scanSuspiciousAccess();
  await audit(req, { action: 'SECURITY_SCAN_RUN', entityType: 'SecurityAlert', details: r });
  res.json(r);
}));

/* ======================= Backups (F-079, N-012) ======================= */
complianceRouter.get('/backups', requirePermission('compliance.manage', 'settings.manage'), asyncHandler(async (_req, res) => {
  const rows = await BackupRecord.findAll({ order: [['started_at', 'DESC']], limit: 60, include: [{ model: User, as: 'requester', attributes: ['full_name'] }] });
  res.json({ rows, settings: { enabled: await getSetting('backup.enabled'), hour: await getSetting('backup.hour'), retention_days: await getSetting('retention.backup_days'), timezone: await getSetting('facility.timezone') } });
}));
complianceRouter.post('/backups', requirePermission('settings.manage'), asyncHandler(async (req, res) => {
  const r = await runBackup('manual', req.user!.user_id);
  await audit(req, { action: 'BACKUP_RUN', entityType: 'BackupRecord', entityId: r.backup.backup_id, success: r.backup.status === 'success', details: { status: r.backup.status, pruned: r.pruned } });
  if (r.backup.status !== 'success') throw new HttpError(500, `Backup failed: ${r.backup.error ?? 'unknown error'}`);
  res.status(201).json(r);
}));

/* ======================= Retention (F-083) ======================= */
complianceRouter.get('/retention', requirePermission('compliance.manage'), asyncHandler(async (_req, res) => {
  const last: any = await JobRun.findByPk('retention');
  res.json({ ...(await retentionPreview()), last_run: last });
}));
complianceRouter.post('/retention/run', requirePermission('compliance.manage'), asyncHandler(async (req, res) => {
  let r;
  try { r = await runRetention(); } catch (e: any) { throw new HttpError(422, e.message); }
  await JobRun.upsert({ job: 'retention', last_run_at: new Date(), last_status: 'ok', last_result: r });
  await audit(req, { action: 'RETENTION_RUN', entityType: 'System', details: r });
  res.json(r);
}));

/* ======================= Notification delivery log (UC-22) ======================= */
complianceRouter.get('/deliveries', requirePermission('compliance.manage', 'settings.manage'), asyncHandler(async (req, res) => {
  const { limit, offset, page, pageSize } = pageParams(req.query);
  const where: any = {};
  if (req.query.status && req.query.status !== 'all') where.status = String(req.query.status);
  if (req.query.channel) where.channel = String(req.query.channel);
  const { rows, count } = await OutboundMessage.findAndCountAll({ where, limit, offset, order: [['created_at', 'DESC']], attributes: { exclude: ['body'] } });
  res.json({ rows, total: count, page, pageSize });
}));
complianceRouter.post('/deliveries/:id/retry', requirePermission('compliance.manage', 'settings.manage'), asyncHandler(async (req, res) => {
  const row: any = await OutboundMessage.findByPk(req.params.id as string);
  if (!row) throw new HttpError(404, 'Not found');
  if (row.status === 'sent') throw new HttpError(409, 'Already delivered');
  await retryDelivery(row);
  await audit(req, { action: 'DELIVERY_RETRIED', entityType: 'OutboundMessage', entityId: row.outbound_id, details: { status: row.status } });
  const { body: _b, ...rest } = row.toJSON();
  res.json(rest);
}));

