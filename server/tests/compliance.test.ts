import fs from 'fs';
import os from 'os';
import path from 'path';
import { AuditLog, BackupRecord, Notification, OutboundMessage, SecurityAlert, User } from '../src/models';
import { sequelize } from '../src/db';
import { setSetting, clearSettingsCache } from '../src/services/settings';
import { scanSuspiciousAccess } from '../src/services/security-monitor';
import { decryptBackup } from '../src/services/backup';
import { sendSms, sentSms, smsTestControl } from '../src/services/sms';
import { retryDelivery } from '../src/services/delivery';
import { runAppointmentReminders, runFollowUpReminders } from '../src/services/reminders';
import { validateBundle } from '../src/services/fhir';
import { csvCell } from '../src/utils/csv';
import { ageBand, zip3 } from '../src/services/anonymize';
import { client, closeDb, login, resetDb } from './helpers';

process.env.BACKUP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ehr-backups-'));
let patientId: number, mrn: string, visitId: number;

beforeAll(async () => {
  await resetDb();
  const fd = await login('frontdesk');
  const r = await fd.post('/api/patients').send({ full_name: 'Grace Hopper', date_of_birth: '1950-12-09', gender: 'female', phone: '5551112222', email: 'grace@example.com', zip: '10001', state: 'NY',
    insurance: [{ provider_name: 'Medicare', policy_number: '1EG4TE5MK73', payer_id: 'MCR01', is_primary: true }] });
  expect(r.status).toBe(201);
  patientId = r.body.patient_id; mrn = r.body.mrn;
  const doc = await login('dr.smith');
  visitId = (await doc.post('/api/clinical/visits').send({ patient_id: patientId, chief_complaint: 'Follow-up of hypertension' })).body.visit_id;
  await doc.post(`/api/clinical/visits/${visitId}/vitals`).send({ blood_pressure: '150/95', pulse_bpm: 80, temperature_c: 36.8, spo2_percent: 97, weight_kg: 60, height_cm: 165 });
  await doc.post(`/api/clinical/patients/${patientId}/problems`).send({ icd10_code: 'I10', description: 'Essential (primary) hypertension' });
  const due = new Date(Date.now() + 3 * 86_400_000).toISOString();
  const note = await doc.post(`/api/clinical/visits/${visitId}/notes`).send({ subjective: 'Headaches', assessment: 'Hypertension', plan: 'Start lisinopril', follow_up_at: due, finalize: true });
  expect(note.status).toBe(201);
});
afterAll(closeDb);

describe('UC-20 privacy consent (F-082)', () => {
  it('shows every consent category with defaults, and records grants with a timestamp', async () => {
    const fd = await login('frontdesk');
    const c0 = await fd.get(`/api/compliance/patients/${patientId}/consents`);
    expect(c0.status).toBe(200);
    expect(c0.body.current.map((c: any) => c.code)).toEqual(expect.arrayContaining(['treatment', 'hipaa_npp', 'sms_communication', 'hie_sharing', 'research']));
    expect(c0.body.current.find((c: any) => c.code === 'sms_communication').granted).toBe(true); // default allowed
    const g = await fd.post(`/api/compliance/patients/${patientId}/consents`).send({ consent_type: 'treatment', is_granted: true, expected_consent_id: null });
    expect(g.status).toBe(201);
    expect(g.body.saved.recorded_at).toBeTruthy();
    expect(g.body.current.find((c: any) => c.code === 'treatment').granted).toBe(true);
  });
  it('asks for review when the consent changed since it was opened (alt 2)', async () => {
    const fd = await login('frontdesk');
    const stale = await fd.post(`/api/compliance/patients/${patientId}/consents`).send({ consent_type: 'treatment', is_granted: false, expected_consent_id: null });
    expect(stale.status).toBe(409);
    expect(stale.body.details.current.is_granted).toBe(true);
  });
  it('denies unauthorized updates (alt 1)', async () => {
    const nurse = await login('nurse.kim');
    expect((await nurse.post(`/api/compliance/patients/${patientId}/consents`).send({ consent_type: 'research', is_granted: false })).status).toBe(403);
  });
  it('lets the patient withdraw text reminders in the portal, and reminders respect it', async () => {
    const c = await client();
    expect((await c.post('/api/portal/register').send({ email: 'grace.portal@example.com', password: 'Portal#2026', accept_terms: true, existing: { mrn, date_of_birth: '1950-12-09', last_name: 'Hopper' } })).status).toBe(201);
    const p = await login('grace.portal@example.com', 'Portal#2026');
    const mine = await p.get(`/api/compliance/patients/${patientId}/consents`);
    expect(mine.body.current.find((x: any) => x.code === 'hipaa_npp').granted).toBe(true); // recorded at sign-up
    expect((await p.post(`/api/compliance/patients/${patientId}/consents`).send({ consent_type: 'sms_communication', is_granted: false })).status).toBe(201);
    expect((await p.get(`/api/compliance/patients/${patientId + 1000}/consents`)).status).toBe(403);
    const fd = await login('frontdesk');
    const slot = new Date(Date.now() + 3 * 3_600_000); slot.setUTCMinutes(0, 0, 0);
    const booked = await fd.post('/api/scheduling/appointments').send({ patient_id: patientId, doctor_user_id: (await User.findOne({ where: { username: 'dr.smith' } }) as any).user_id, appointment_at: slot.toISOString(), reason: 'BP check', force: true });
    expect([201, 409, 422]).toContain(booked.status);
    sentSms.length = 0;
    await runAppointmentReminders();
    expect(sentSms.find((s) => s.to === '5551112222')).toBeUndefined();
  });
});

describe('F-080 FHIR R4 export', () => {
  it('exports a valid bundle with coded resources and audits it', async () => {
    const doc = await login('dr.smith');
    const r = await doc.get(`/api/compliance/fhir/patients/${patientId}`);
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toMatch(/application\/fhir\+json/);
    const b = JSON.parse(r.text);
    expect(b.resourceType).toBe('Bundle');
    expect(validateBundle(b)).toEqual([]);
    const types = b.entry.map((e: any) => e.resource.resourceType);
    expect(types).toEqual(expect.arrayContaining(['Patient', 'Coverage', 'Condition', 'Encounter', 'Observation', 'DocumentReference']));
    const cond = b.entry.find((e: any) => e.resource.resourceType === 'Condition').resource;
    expect(cond.code.coding[0]).toMatchObject({ system: 'http://hl7.org/fhir/sid/icd-10-cm', code: 'I10' });
    const bp = b.entry.find((e: any) => e.resource.code?.coding?.[0]?.code === '85354-9').resource;
    expect(bp.component.map((c: any) => c.valueQuantity.value)).toEqual([150, 95]);
    expect(await AuditLog.count({ where: { action: 'FHIR_EXPORTED', patient_id: patientId } })).toBe(1);
  });
  it('requires HIE consent for sharing, and the export permission', async () => {
    const doc = await login('dr.smith');
    expect((await doc.get(`/api/compliance/fhir/patients/${patientId}?purpose=hie`)).status).toBe(409);
    expect((await (await login('nurse.kim')).get(`/api/compliance/fhir/patients/${patientId}`)).status).toBe(403);
    expect(validateBundle({ resourceType: 'Bundle', entry: [{ fullUrl: 'urn:uuid:x', resource: { resourceType: 'Observation', id: 'x' } }] })).toContain('Observation/x is missing status');
  });
  it('lets the patient download their own record', async () => {
    const p = await login('grace.portal@example.com', 'Portal#2026');
    expect((await p.get(`/api/compliance/fhir/patients/${patientId}`)).status).toBe(200);
  });
});

describe('UC-21 audit review and suspicious access (F-085)', () => {
  it('logs refused reads and raises one alert per pattern', async () => {
    const nurse = await login('nurse.kim');
    expect((await nurse.get('/api/compliance/alerts')).status).toBe(403);
    await new Promise((r) => setTimeout(r, 200)); // the audit row is written after the response finishes
    const denied: any = await AuditLog.findOne({ where: { action: 'GET /api/compliance/alerts', success: false }, order: [['created_at', 'DESC']] });
    expect(denied.details.status).toBe(403);

    await setSetting('security.max_patients_per_hour', 3);
    const lee: any = await User.findOne({ where: { username: 'dr.lee' } });
    await AuditLog.bulkCreate([101, 102, 103, 104, 105].map((pid) => ({ user_id: lee.user_id, action: 'PATIENT_VIEWED', entity_type: 'Patient', patient_id: pid, ip_address: '10.0.0.5', success: true })));
    await AuditLog.bulkCreate(Array.from({ length: 10 }, () => ({ user_id: null, action: 'LOGIN_FAILED', entity_type: 'User', ip_address: '203.0.113.9', success: false, details: { identifier: 'admin' } })));
    const first = await scanSuspiciousAccess();
    expect(first.created).toBeGreaterThanOrEqual(2);
    expect((await scanSuspiciousAccess()).created).toBe(0); // deduplicated
    const mass: any = await SecurityAlert.findOne({ where: { rule: 'mass_access', user_id: lee.user_id } });
    expect(mass.severity).toBe('high');
    expect(await SecurityAlert.count({ where: { rule: 'failed_logins', ip_address: '203.0.113.9' } })).toBe(1);
    const admin: any = await User.findOne({ where: { username: 'admin' } });
    expect(await Notification.count({ where: { user_id: admin.user_id, type: 'security' } })).toBeGreaterThanOrEqual(2);
  });
  it('lets an admin review and close an alert with a note', async () => {
    const admin = await login('admin');
    const list = await admin.get('/api/compliance/alerts?status=open');
    expect(list.status).toBe(200);
    const id = list.body.rows[0].alert_id;
    expect((await admin.put(`/api/compliance/alerts/${id}`).send({ status: 'resolved' })).status).toBe(422);
    const done = await admin.put(`/api/compliance/alerts/${id}`).send({ status: 'resolved', review_notes: 'Covering for a colleague; confirmed with manager' });
    expect(done.status).toBe(200);
    expect(done.body.reviewed_at).toBeTruthy();
  });
  it('gives an access report for one patient, to admins and the patient', async () => {
    const admin = await login('admin');
    const r = await admin.get(`/api/compliance/patients/${patientId}/access-report`);
    expect(r.status).toBe(200);
    expect(r.body.rows.some((x: any) => x.action === 'FHIR_EXPORTED')).toBe(true);
    const p = await login('grace.portal@example.com', 'Portal#2026');
    const mine = await p.get(`/api/compliance/patients/${patientId}/access-report`);
    expect(mine.status).toBe(200);
    expect(mine.body.rows[0].ip_address).toBeUndefined();
  });
});

describe('F-079 backups and F-083 retention', () => {
  it('writes an encrypted, restorable backup and prunes expired ones', async () => {
    const oldFile = path.join(process.env.BACKUP_DIR!, 'ehr-old.sql.gz.enc');
    fs.writeFileSync(oldFile, 'x');
    await BackupRecord.create({ file_name: 'ehr-old.sql.gz.enc', status: 'success', started_at: new Date(Date.now() - 40 * 86_400_000) });
    const sa = await login('superadmin');
    const r = await sa.post('/api/compliance/backups');
    expect(r.status).toBe(201);
    expect(r.body.pruned).toBe(1);
    expect(fs.existsSync(oldFile)).toBe(false);
    const file = path.join(process.env.BACKUP_DIR!, r.body.backup.file_name);
    expect(fs.readFileSync(file).subarray(0, 6).toString()).toBe('EHRBK1');
    const sql = await new Promise<string>((resolve, reject) => { let s = ''; decryptBackup(file).on('data', (d) => { s += d; }).on('end', () => resolve(s)).on('error', reject); });
    expect(sql).toContain('PostgreSQL database dump');
    expect(sql).toContain('CREATE TABLE public.patient');
    expect((await (await login('admin')).post('/api/compliance/backups')).status).toBe(403); // super admin only
  }, 60_000);
  it('applies the retention policy and never goes below six years of audit logs', async () => {
    const row: any = await AuditLog.create({ action: 'ANCIENT', entity_type: 'Test', success: true });
    await sequelize.query(`UPDATE audit_log SET created_at = now() - interval '8 years' WHERE audit_log_id = ${row.audit_log_id}`);
    const admin = await login('admin');
    const prev = await admin.get('/api/compliance/retention');
    expect(prev.body.eligible.audit_logs).toBe(1);
    expect(prev.body.policy.patient_records).toBe('permanent');
    const run = await admin.post('/api/compliance/retention/run');
    expect(run.status).toBe(200);
    expect(run.body.audit_logs).toBe(1);
    await setSetting('retention.audit_log_years', 3);
    expect((await admin.post('/api/compliance/retention/run')).status).toBe(422);
    await setSetting('retention.audit_log_years', 7);
  });
});

describe('F-084 compliance report', () => {
  it('summarizes safeguards as JSON, CSV and PDF', async () => {
    const admin = await login('admin');
    const r = await admin.get('/api/compliance/report');
    expect(r.status).toBe(200);
    expect(r.body.checks.length).toBeGreaterThan(8);
    expect(r.body.checks.find((c: any) => c.requirement.startsWith('Data backup')).status).toBe('pass');
    expect((await admin.get('/api/compliance/report?format=csv')).text.split('\n')[0]).toBe('framework,area,requirement,status,detail');
    const pdf = await admin.get('/api/compliance/report?format=pdf').buffer(true).parse((res, cb) => { const c: Buffer[] = []; res.on('data', (d: Buffer) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); });
    expect(pdf.body.subarray(0, 4).toString()).toBe('%PDF');
    expect((await (await login('dr.smith')).get('/api/compliance/report')).status).toBe(403);
  });
  it('adds Pakistan checks and GST wording when configured (client SRS)', async () => {
    await setSetting('compliance.frameworks', ['HIPAA', 'PK']);
    await setSetting('billing.tax_label', 'GST'); await setSetting('billing.currency', 'PKR');
    const admin = await login('admin');
    const r = await admin.get('/api/compliance/report');
    expect(r.body.checks.filter((c: any) => c.framework === 'Pakistan').length).toBe(6);
    expect(r.body.checks.some((c: any) => c.requirement.startsWith('PECA 2016'))).toBe(true);
    const cfg = await (await login('frontdesk')).get('/api/billing/config');
    expect(cfg.body).toMatchObject({ tax_label: 'GST', currency: 'PKR' });
    expect((await admin.get('/api/finance/reports/tax')).body.tax_label).toBe('GST');
    await setSetting('compliance.frameworks', ['HIPAA']); await setSetting('billing.tax_label', 'Sales tax'); await setSetting('billing.currency', 'USD');
  });
});

describe('UC-19 reports and anonymization (F-078)', () => {
  it('builds the clinical dashboard, disease trends and operations reports', async () => {
    const doc = await login('dr.smith');
    const c = await doc.get('/api/reports/clinical');
    expect(c.status).toBe(200);
    expect(c.body.kpis.visits).toBeGreaterThanOrEqual(1);
    expect(c.body.series).toHaveLength(30);
    const t = await doc.get('/api/reports/disease-trends?interval=month');
    expect(t.body.series.find((s: any) => s.code === 'I10').name).toMatch(/hypertension/i);
    const o = await doc.get('/api/reports/operations');
    expect(o.status).toBe(200);
    expect(o.body.finance).toBeNull(); // doctors don't see finance figures
  });
  it('runs custom reports with small-cell suppression and dataset permissions', async () => {
    const doc = await login('dr.smith');
    const r = await doc.post('/api/reports/custom').send({ dataset: 'diagnoses', group_by: ['icd10_category'], metrics: ['count', 'patients'] });
    expect(r.status).toBe(200);
    expect(r.body.rows.find((x: any) => x.icd10_category === 'I10').count).toBe('<11');
    const raw = await doc.post('/api/reports/custom').send({ dataset: 'diagnoses', group_by: ['icd10_category'], metrics: ['count'], anonymize: false });
    expect(typeof raw.body.rows[0].count).toBe('number');
    expect((await doc.post('/api/reports/custom').send({ dataset: 'invoices', metrics: ['count'] })).status).toBe(403);
    expect((await doc.post('/api/reports/custom').send({ dataset: 'visits', group_by: ['full_name'] })).status).toBe(400);
    const csv = await doc.post('/api/reports/custom?format=csv').send({ dataset: 'visits', group_by: ['visit_type'], metrics: ['count'] });
    expect(csv.text.split('\n')[0]).toBe('Visit type,Visits');
    const saved = await doc.post('/api/reports/saved').send({ name: 'Visits by type', params: { dataset: 'visits', group_by: ['visit_type'], metrics: ['count'] } });
    expect(saved.status).toBe(201);
    expect((await doc.get('/api/reports/saved')).body).toHaveLength(1);
  });
  it('produces a de-identified extract without identifiers, honouring research opt-outs', async () => {
    const admin = await login('admin');
    const r = await admin.get('/api/reports/deidentified');
    expect(r.status).toBe(200);
    const row = r.body.preview.find((x: any) => x.diagnoses.includes('I10'));
    expect(row.subject).toMatch(/^P-[0-9A-F]{10}$/);
    expect(row.age_group).toMatch(/^\d+-\d+$|90\+/);
    expect(row.zip3).toBe('100');
    expect(JSON.stringify(r.body)).not.toContain('Grace');
    expect(JSON.stringify(r.body)).not.toContain(mrn);
    const fd = await login('frontdesk');
    await fd.post(`/api/compliance/patients/${patientId}/consents`).send({ consent_type: 'research', is_granted: false });
    const after = await admin.get('/api/reports/deidentified');
    expect(after.body.excluded_opted_out).toBeGreaterThanOrEqual(1);
    expect(after.body.preview.find((x: any) => x.diagnoses.includes('I10'))).toBeUndefined();
  });
  it('generalizes quasi-identifiers and neutralizes CSV formulas', () => {
    expect(ageBand('1930-01-01', new Date('2026-01-02'))).toBe('90+');
    expect(ageBand('1990-06-01', new Date('2026-01-02'))).toBe('35-39');
    expect(zip3('03601')).toBe('000');
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('-5')).toBe('-5');
  });
});

describe('1.5.6 messaging, emergency alerts and delivery retries (UC-22)', () => {
  it('sends a message between staff and a department-wide message', async () => {
    const doc = await login('dr.smith');
    const nurseId = (await User.findOne({ where: { username: 'nurse.kim' } }) as any).user_id;
    const m = await doc.post('/api/messages').send({ recipient_user_id: nurseId, subject: 'Bed 4', body: 'Please recheck BP in 30 minutes', patient_id: patientId, priority: 'urgent' });
    expect(m.status).toBe(201);
    const nurse = await login('nurse.kim');
    const inbox = await nurse.get('/api/messages');
    expect(inbox.body.unread).toBe(1);
    expect(inbox.body.rows[0].Patient.mrn).toBe(mrn);
    const reply = await nurse.post('/api/messages').send({ reply_to: inbox.body.rows[0].message_id, body: 'Done, 138/88' });
    expect(reply.body.thread_id).toBe(m.body.thread_id);
    await nurse.post(`/api/messages/${inbox.body.rows[0].message_id}/read`);
    expect((await nurse.get('/api/messages/unread-count')).body.unread).toBe(0);
    const thread = await doc.get(`/api/messages/thread/${m.body.thread_id}`);
    expect(thread.body).toHaveLength(2);
    const recips = await doc.get('/api/messages/recipients');
    const dept = recips.body.users.find((u: any) => u.username === 'nurse.kim').department_id;
    const d = await doc.post('/api/messages').send({ department_id: dept, body: 'Team huddle at 3 pm' });
    expect(d.status).toBe(201);
    const sent = await doc.get('/api/messages?box=sent');
    expect(sent.body.rows.filter((x: any) => x.thread_id === d.body.thread_id)).toHaveLength(1);
    const p = await login('grace.portal@example.com', 'Portal#2026');
    expect((await p.get('/api/messages')).status).toBe(403);
  });
  it('broadcasts emergency alerts to staff', async () => {
    const nurse = await login('nurse.kim');
    const r = await nurse.post('/api/notifications/broadcast').send({ audience: 'all', message: 'Code Blue', location: 'Ward 2, bed 4', priority: 'emergency' });
    expect(r.status).toBe(201);
    expect(r.body.recipients).toBeGreaterThan(5);
    const doc = await login('dr.smith');
    expect((await doc.get('/api/notifications')).body.rows[0].message).toMatch(/^EMERGENCY: Code Blue — Ward 2, bed 4/);
    expect((await (await login('frontdesk')).post('/api/notifications/broadcast').send({ audience: 'all', message: 'Test alert' })).status).toBe(403);
  });
  it('records failed deliveries and retries them', async () => {
    smsTestControl.failNext = 1;
    await sendSms('5550001111', 'Your lab results are ready');
    const row: any = await OutboundMessage.findOne({ where: { recipient: '5550001111' } });
    expect(row.status).toBe('failed');
    await retryDelivery(row);
    expect(row.status).toBe('sent');
    expect(row.attempts).toBe(2);
    const admin = await login('admin');
    expect((await admin.get('/api/compliance/deliveries?status=sent')).body.rows.some((x: any) => x.recipient === '5550001111')).toBe(true);
  });
  it('reminds the patient to book a requested follow-up, once', async () => {
    clearSettingsCache();
    const fd = await login('frontdesk');
    await fd.post(`/api/compliance/patients/${patientId}/consents`).send({ consent_type: 'sms_communication', is_granted: true });
    // cancel any booked appointment so the follow-up is still unbooked
    await sequelize.query(`UPDATE appointment SET status = 'cancelled' WHERE patient_id = ${patientId}`);
    sentSms.length = 0;
    expect((await runFollowUpReminders()).sent).toBe(1);
    expect(sentSms.find((s) => s.to === '5551112222')?.body).toMatch(/follow-up/);
    expect((await runFollowUpReminders()).sent).toBe(0);
  });
});
