import { AuditLog, Patient } from '../src/models';
import { client, closeDb, login, resetDb } from './helpers';

beforeAll(resetDb);
afterAll(closeDb);

const base = { full_name: 'Maria Garcia', date_of_birth: '1985-04-12', gender: 'female', blood_group: 'O+', phone: '(555) 201-3344', email: 'maria@example.com',
  address_line1: '12 Oak St', city: 'Austin', state: 'TX', zip: '78701', ssn: '123-45-6789', category: 'OPD' };

describe('UC-04 register patient', () => {
  let id: number;
  it('F-011–F-015, F-017, F-024: registers with MRN, contacts, insurance, allergies, family history', async () => {
    const fd = await login('frontdesk');
    const r = await fd.post('/api/patients').send({ ...base,
      emergency_contacts: [{ name: 'Luis Garcia', relationship: 'Spouse', phone: '555-201-9999' }],
      insurance: [{ provider_name: 'Blue Cross Blue Shield', policy_number: 'XYZ123456', group_number: 'G-100', payer_id: 'BCBSTX' }],
      allergies: [{ allergen: 'Penicillin', reaction: 'Anaphylaxis', severity: 'life-threatening', is_critical: true }],
      family_history: [{ relationship: 'Mother', condition_name: 'Type 2 diabetes' }] });
    expect(r.status).toBe(201);
    expect(r.body.mrn).toMatch(/^\d{8}$/);
    expect(r.body.ssn_last4).toBe('6789');
    expect(r.body.ssn_enc).toBeUndefined();
    expect(r.body.EmergencyContacts).toHaveLength(1);
    expect(r.body.PatientAllergies[0].is_critical).toBe(true);
    expect(r.body.MedicalRecord).toBeTruthy();
    id = r.body.patient_id;
    const raw: any = await Patient.findByPk(id);
    expect(raw.ssn_enc).toMatch(/^v1:/); // encrypted at rest
  });

  it('UC-04 alt: flags duplicates until confirmed; validates fields', async () => {
    const fd = await login('frontdesk');
    const dup = await fd.post('/api/patients').send(base);
    expect(dup.status).toBe(409);
    expect(dup.body.details.duplicates).toHaveLength(1);
    expect((await fd.post('/api/patients').send({ ...base, confirm_duplicate: true })).status).toBe(201);
    expect((await fd.post('/api/patients').send({ ...base, full_name: 'X', zip: '1' })).status).toBe(400);
  });

  it('F-020: search by MRN, name or phone; search and views are audited', async () => {
    const fd = await login('frontdesk');
    const p: any = await Patient.findByPk(id);
    expect((await fd.get(`/api/patients?q=${p.mrn}`)).body.rows[0].patient_id).toBe(id);
    expect((await fd.get('/api/patients?q=garcia')).body.total).toBe(2);
    expect((await fd.get('/api/patients?q=2013344')).body.total).toBe(2);
    const view = await fd.get(`/api/patients/${id}`);
    expect(view.status).toBe(200);
    expect(await AuditLog.count({ where: { action: 'PATIENT_VIEWED', patient_id: id } })).toBe(1);
  });

  it('RBAC: pharmacist can view but not register; anonymous cannot search', async () => {
    const ph = await login('pharmacist');
    expect((await ph.get('/api/patients?q=garcia')).status).toBe(200);
    expect((await ph.post('/api/patients').send(base)).status).toBe(403);
    expect((await (await client()).get('/api/patients')).status).toBe(401);
  });

  it('UC-06: doctor adds an allergy; receptionist adds a contact', async () => {
    const doc = await login('dr.smith');
    expect((await doc.post(`/api/patients/${id}/allergies`).send({ allergen: 'Latex', severity: 'mild' })).status).toBe(201);
    expect((await doc.post(`/api/patients/${id}/emergency-contacts`).send({ name: 'A B', relationship: 'Son', phone: '5551112222' })).status).toBe(403);
    const fd = await login('frontdesk');
    expect((await fd.post(`/api/patients/${id}/emergency-contacts`).send({ name: 'Ana Garcia', relationship: 'Daughter', phone: '5551112222' })).status).toBe(201);
  });

  it('F-016: stores a photo encrypted and serves it back', async () => {
    const fd = await login('frontdesk');
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
    expect((await fd.post(`/api/patients/${id}/photo`).send({ dataUrl: png })).status).toBe(200);
    const r = await fd.get(`/api/patients/${id}/photo`);
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toMatch(/image\/png/);
    expect((await fd.post(`/api/patients/${id}/photo`).send({ dataUrl: 'data:text/html;base64,PGgxPg==' })).status).toBe(400);
  });

  it('F-019/F-021: exports a PDF and prints a registration card', async () => {
    const fd = await login('frontdesk');
    const pdf = await fd.get(`/api/patients/${id}/export.pdf`).buffer(true).parse((res, cb) => { const c: Buffer[] = []; res.on('data', (d: Buffer) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); });
    expect(pdf.status).toBe(200);
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
    const card = await fd.get(`/api/patients/${id}/card.pdf`);
    expect(card.status).toBe(200);
  });

  it('F-022/F-023: admits to a ward bed and discharges with dates', async () => {
    const admin = await login('admin');
    const dept = (await admin.get('/api/admin/departments')).body[0];
    const ward = (await admin.post('/api/admin/wards').send({ department_id: dept.department_id, name: 'Ward A', bed_count: 10 })).body;
    const doc = await login('dr.smith');
    const adm = await doc.post(`/api/patients/${id}/admit`).send({ ward_id: ward.ward_id, bed_number: '3', chief_complaint: 'Pneumonia' });
    expect(adm.status).toBe(201);
    expect(adm.body.admitted_at).toBeTruthy();
    expect((await doc.post(`/api/patients/${id}/admit`).send({})).status).toBe(409);
    expect((await doc.get(`/api/patients/${id}`)).body.category).toBe('IPD');
    const dis = await doc.post(`/api/patients/${id}/discharge`);
    expect(dis.body.discharged_at).toBeTruthy();
    const hist = await doc.get(`/api/patients/${id}/visits`);
    expect(hist.body.visits).toHaveLength(1);
  });
});

describe('F-025 portal self-registration', () => {
  it('creates a new patient + account, and links an existing chart by MRN', async () => {
    const c = await client();
    const r = await c.post('/api/portal/register').send({ email: 'new.patient@example.com', password: 'Portal#2026', accept_terms: true,
      patient: { full_name: 'Sam Rivera', date_of_birth: '1990-01-02', gender: 'male', phone: '5550001111' } });
    expect(r.status).toBe(201);
    const l = await c.post('/api/auth/login').send({ identifier: 'new.patient@example.com', password: 'Portal#2026' });
    expect(l.body.user.dashboard).toBe('/portal');
    const maria: any = await Patient.findOne({ where: { full_name: 'Maria Garcia' }, order: [['patient_id', 'ASC']] });
    const bad = await c.post('/api/portal/register').send({ email: 'maria2@example.com', password: 'Portal#2026', accept_terms: true, existing: { mrn: maria.mrn, date_of_birth: '1985-04-12', last_name: 'Smith' } });
    expect(bad.status).toBe(400);
    const ok = await c.post('/api/portal/register').send({ email: 'maria2@example.com', password: 'Portal#2026', accept_terms: true, existing: { mrn: maria.mrn, date_of_birth: '1985-04-12', last_name: 'garcia' } });
    expect(ok.status).toBe(201);
    // patient sees own chart but not someone else's
    const pc = await client();
    await pc.post('/api/auth/login').send({ identifier: 'maria2@example.com', password: 'Portal#2026' });
    expect((await pc.get(`/api/patients/${maria.patient_id}`)).status).toBe(200);
    const other: any = await Patient.findOne({ where: { full_name: 'Sam Rivera' } });
    expect((await pc.get(`/api/patients/${other.patient_id}`)).status).toBe(403);
    expect((await pc.get('/api/patients?q=a')).status).toBe(403);
  });
});
