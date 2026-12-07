import { Medicine, Notification, PatientMedication, User } from '../src/models';
import { client, closeDb, login, PASSWORD, resetDb } from './helpers';

let patientId: number, mrn: string, visitId: number, doctorId: number;
const med = async (name: string) => Number(((await Medicine.findOne({ where: { generic_name: name } })) as any).medicine_id);

beforeAll(async () => {
  await resetDb();
  doctorId = Number(((await User.findOne({ where: { username: 'dr.smith' } })) as any).user_id);
  const fd = await login('frontdesk');
  const r = await fd.post('/api/patients').send({ full_name: 'Carla Diaz', date_of_birth: '1958-04-12', gender: 'female', phone: '5551112222',
    allergies: [{ allergen: 'Penicillin', reaction: 'Anaphylaxis', severity: 'life-threatening', is_critical: true }] });
  expect(r.status).toBe(201);
  patientId = r.body.patient_id; mrn = r.body.mrn;
});
afterAll(closeDb);

describe('UC-14 encounter and UC-09 vitals', () => {
  it('doctor starts a visit; nurse records vitals in US units with BMI and abnormal flags', async () => {
    const doc = await login('dr.smith');
    const v = await doc.post('/api/clinical/visits').send({ patient_id: patientId, chief_complaint: 'Chest tightness' });
    expect(v.status).toBe(201);
    visitId = v.body.visit_id;
    expect(Number(v.body.doctor_user_id)).toBe(doctorId);

    const nurse = await login('nurse.kim');
    const r = await nurse.post(`/api/clinical/visits/${visitId}/vitals`).send({ blood_pressure: '190/100', temperature_f: 98.6, pulse_bpm: 88, spo2_percent: 97, weight_lb: 176, height_in: 66 });
    expect(r.status).toBe(201);
    expect(Number(r.body.temperature_c)).toBe(37);
    expect(Number(r.body.bmi)).toBeCloseTo(28.4, 1);
    expect(r.body.abnormal_flags.systolic).toBe('critical_high');
    expect(r.body.abnormal_flags.diastolic).toBe('high');
    // 1.5.6 critical vitals notify the attending doctor
    expect(await Notification.count({ where: { user_id: doctorId, type: 'critical_vital' } })).toBe(1);
  });

  it('rejects empty or out-of-range vitals', async () => {
    const nurse = await login('nurse.kim');
    expect((await nurse.post(`/api/clinical/visits/${visitId}/vitals`).send({})).status).toBe(400);
    expect((await nurse.post(`/api/clinical/visits/${visitId}/vitals`).send({ pulse_bpm: 900 })).status).toBe(400);
  });

  it('receptionists cannot record vitals or read clinical data', async () => {
    const fd = await login('frontdesk');
    expect((await fd.post(`/api/clinical/visits/${visitId}/vitals`).send({ pulse_bpm: 70 })).status).toBe(403);
    expect((await fd.get(`/api/clinical/visits/${visitId}`)).status).toBe(403);
  });
});

describe('UC-10 SOAP notes', () => {
  let noteId: number;
  it('saves a draft, refuses to finalize an incomplete note, then finalizes and locks it', async () => {
    const doc = await login('dr.smith');
    const d = await doc.post(`/api/clinical/visits/${visitId}/notes`).send({ subjective: 'Chest tightness for 2 days', objective: 'BP 190/100' });
    expect(d.status).toBe(201);
    expect(d.body.status).toBe('draft');
    noteId = d.body.note_id;
    expect((await doc.put(`/api/clinical/notes/${noteId}`).send({ finalize: true })).status).toBe(400);
    const f = await doc.put(`/api/clinical/notes/${noteId}`).send({ assessment: 'Hypertensive urgency', plan: 'Start amlodipine; recheck in 1 week', follow_up_at: '2027-01-15', finalize: true });
    expect(f.status).toBe(200);
    expect(f.body.status).toBe('final');
    expect((await doc.put(`/api/clinical/notes/${noteId}`).send({ plan: 'changed' })).status).toBe(403);
    expect((await doc.del(`/api/clinical/notes/${noteId}`)).status).toBe(403);
  });

  it('adds an addendum that references the original note', async () => {
    const doc = await login('dr.smith');
    const a = await doc.post(`/api/clinical/notes/${noteId}/addendum`).send({ text: 'Patient also reports mild headache.' });
    expect(a.status).toBe(201);
    expect(Number(a.body.addendum_of)).toBe(noteId);
  });

  it('nurses cannot write SOAP notes but can write nursing notes', async () => {
    const nurse = await login('nurse.kim');
    expect((await nurse.post(`/api/clinical/visits/${visitId}/notes`).send({ subjective: 'x', assessment: 'y', plan: 'z' })).status).toBe(403);
    expect((await nurse.post(`/api/clinical/visits/${visitId}/notes`).send({ note_type: 'nursing', objective: 'Resting comfortably', finalize: true })).status).toBe(201);
  });

  it('F-036: the follow-up appears in the front desk list', async () => {
    const fd = await login('frontdesk');
    const r = await fd.get('/api/clinical/follow-ups');
    expect(r.status).toBe(200);
    expect(r.body.some((f: any) => f.patient.patient_id === patientId)).toBe(true);
  });

  it('templates: list seeded templates and create one', async () => {
    const doc = await login('dr.smith');
    expect((await doc.get('/api/clinical/templates')).body.length).toBeGreaterThan(0);
    expect((await doc.post('/api/clinical/templates').send({ name: 'My HTN follow-up', assessment: 'Essential hypertension' })).status).toBe(201);
  });
});

describe('UC-11 prescriptions with safety checks', () => {
  it('F-031: blocks a drug the patient is critically allergic to unless overridden', async () => {
    const doc = await login('dr.smith');
    const amox = await med('Amoxicillin');
    const chk = await doc.post(`/api/clinical/visits/${visitId}/prescriptions/check`).send({ medicine_ids: [amox] });
    expect(chk.body.some((w: any) => w.type === 'allergy' && w.severity === 'critical')).toBe(true);
    const blocked = await doc.post(`/api/clinical/visits/${visitId}/prescriptions`).send({ items: [{ medicine_id: amox, dosage: '500 mg', frequency: 'TID' }], signature_password: PASSWORD });
    expect(blocked.status).toBe(409);
    expect(blocked.body.details.warnings.length).toBeGreaterThan(0);
  });

  it('F-040: signing requires the prescriber password', async () => {
    const doc = await login('dr.smith');
    const aml = await med('Amlodipine');
    const bad = await doc.post(`/api/clinical/visits/${visitId}/prescriptions`).send({ items: [{ medicine_id: aml, dosage: '5 mg', frequency: 'daily', quantity: 30 }], signature_password: 'wrong' });
    expect(bad.status).toBe(401);
    const ok = await doc.post(`/api/clinical/visits/${visitId}/prescriptions`).send({ items: [{ medicine_id: aml, dosage: '5 mg', frequency: 'daily', quantity: 30 }], signature_password: PASSWORD });
    expect(ok.status).toBe(201);
    expect(ok.body.prescription.status).toBe('signed');
    expect(ok.body.prescription.e_signature).toMatch(/Electronically signed by/);
    expect(await PatientMedication.count({ where: { patient_id: patientId, status: 'active' } })).toBe(1);
    const pdf = await doc.get(`/api/clinical/prescriptions/${ok.body.prescription.prescription_id}/pdf`);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toMatch(/pdf/);
  });

  it('F-030: warns on drug interactions with current medications; draft can be signed later', async () => {
    const doc = await login('dr.smith');
    const warf = await med('Warfarin'), ibu = await med('Ibuprofen');
    const chk = await doc.post(`/api/clinical/visits/${visitId}/prescriptions/check`).send({ medicine_ids: [warf, ibu] });
    expect(chk.body.some((w: any) => w.type === 'interaction')).toBe(true);
    const draft = await doc.post(`/api/clinical/visits/${visitId}/prescriptions`).send({ sign: false, items: [{ medicine_id: warf, dosage: '5 mg', frequency: 'daily' }] });
    expect(draft.status).toBe(201);
    expect(draft.body.prescription.status).toBe('draft');
    const id = draft.body.prescription.prescription_id;
    expect((await doc.get(`/api/clinical/prescriptions/${id}/pdf`)).status).toBe(409);
    const s = await doc.post(`/api/clinical/prescriptions/${id}/sign`).send({ signature_password: PASSWORD });
    expect(s.status).toBe(200);
    expect(s.body.status).toBe('signed');
  });

  it('validation: needs at least one medicine with dosage', async () => {
    const doc = await login('dr.smith');
    expect((await doc.post(`/api/clinical/visits/${visitId}/prescriptions`).send({ items: [] })).status).toBe(400);
    expect((await doc.post(`/api/clinical/visits/${visitId}/prescriptions`).send({ items: [{ medicine_id: await med('Metformin'), frequency: 'BID' }] })).status).toBe(400);
  });

  it('nurses cannot prescribe', async () => {
    const nurse = await login('nurse.kim');
    expect((await nurse.post(`/api/clinical/visits/${visitId}/prescriptions`).send({ items: [{ medicine_id: await med('Metformin'), dosage: '500 mg', frequency: 'BID' }] })).status).toBe(403);
  });
});

describe('patient clinical lists', () => {
  it('F-056: problem list validates ICD-10-CM codes', async () => {
    const doc = await login('dr.smith');
    expect((await doc.post(`/api/clinical/patients/${patientId}/problems`).send({ icd10_code: 'XYZ', description: 'bad' })).status).toBe(400);
    expect((await doc.post(`/api/clinical/patients/${patientId}/problems`).send({ icd10_code: 'I10', description: 'Essential (primary) hypertension', onset_date: '2026-12-01' })).status).toBe(201);
    const s = await doc.get('/api/clinical/icd10?q=hypertension');
    expect(s.body.some((r: any) => r.code === 'I10')).toBe(true);
  });

  it('F-053/F-054: immunizations and surgical history', async () => {
    const nurse = await login('nurse.kim');
    expect((await nurse.post(`/api/clinical/patients/${patientId}/immunizations`).send({ vaccine_name: 'Influenza, seasonal', cvx_code: '141', administered_at: '2026-10-01', lot_number: 'FL123' })).status).toBe(201);
    const doc = await login('dr.smith');
    expect((await doc.post(`/api/clinical/patients/${patientId}/surgeries`).send({ procedure_name: 'Appendectomy', cpt_code: '44950', performed_on: '1990-06-01' })).status).toBe(201);
    const sum = await doc.get(`/api/clinical/patients/${patientId}/summary`);
    expect(sum.status).toBe(200);
    expect(sum.body.problems).toHaveLength(1);
    expect(sum.body.immunizations).toHaveLength(1);
    expect(sum.body.surgeries).toHaveLength(1);
    expect(sum.body.medications.length).toBeGreaterThanOrEqual(2);
    expect(sum.body.last_vitals).toBeTruthy();
  });

  it('F-058: vitals history for trends', async () => {
    const doc = await login('dr.smith');
    const r = await doc.get(`/api/clinical/patients/${patientId}/vitals`);
    expect(r.body.rows).toHaveLength(1);
    expect(r.body.rows[0].age_months).toBeGreaterThan(800);
  });
});

describe('referrals, nursing and discharge', () => {
  it('F-038: referral notifies the receiving doctor and prints a letter', async () => {
    const doc = await login('dr.smith');
    const lee: any = await User.findOne({ where: { username: 'dr.lee' } });
    const r = await doc.post(`/api/clinical/visits/${visitId}/referrals`).send({ referred_to: 'Dr. Lee', specialty: 'Cardiology', referred_to_user_id: lee.user_id, reason: 'Evaluate chest tightness' });
    expect(r.status).toBe(201);
    expect(await Notification.count({ where: { user_id: lee.user_id, type: 'referral' } })).toBe(1);
    const leeC = await login('dr.lee');
    expect((await leeC.get('/api/clinical/referrals')).body).toHaveLength(1);
    expect((await doc.post(`/api/clinical/referrals/${r.body.referral_id}/status`).send({ status: 'accepted' })).status).toBe(403);
    expect((await leeC.post(`/api/clinical/referrals/${r.body.referral_id}/status`).send({ status: 'accepted' })).status).toBe(200);
    const pdf = await doc.get(`/api/clinical/referrals/${r.body.referral_id}/letter.pdf`);
    expect(pdf.status).toBe(200);
  });

  it('nurse care plan and medication administration with allergy guard', async () => {
    const nurse = await login('nurse.kim');
    expect((await nurse.post(`/api/clinical/visits/${visitId}/care-plans`).send({ goal: 'BP below 140/90 within 48h', interventions: 'q4h BP checks' })).status).toBe(201);
    expect((await nurse.post(`/api/clinical/visits/${visitId}/medication-administrations`).send({ medicine_name: 'Penicillin G', dose_given: '1 MU', route: 'IV' })).status).toBe(409);
    expect((await nurse.post(`/api/clinical/visits/${visitId}/medication-administrations`).send({ medicine_name: 'Amlodipine 5 mg', dose_given: '5 mg', route: 'PO' })).status).toBe(201);
  });

  it('F-035: uploads a medical image to the visit and serves it back; front desk cannot read it', async () => {
    const doc = await login('dr.smith');
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
    expect((await doc.post(`/api/clinical/visits/${visitId}/images`).send({ dataUrl: png, image_type: 'Hologram' })).status).toBe(400);
    const up = await doc.post(`/api/clinical/visits/${visitId}/images`).send({ dataUrl: png, image_type: 'X-ray', description: 'Chest PA' });
    expect(up.status).toBe(201);
    const file = await doc.get(`/api/clinical/images/${up.body.image_id}/file`);
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toMatch(/image\/png/);
    expect((await (await login('frontdesk')).get(`/api/clinical/images/${up.body.image_id}/file`)).status).toBe(403);
  });

  it('F-057: discharge summary closes the visit; closed visits refuse new data', async () => {
    const doc = await login('dr.smith');
    const ds = await doc.post(`/api/clinical/visits/${visitId}/discharge-summary`).send({ summary_text: 'BP controlled on amlodipine. Stable for discharge.', diagnosis: 'I10 Essential hypertension',
      discharge_medications: 'Amlodipine 5 mg daily', follow_up_instructions: 'Clinic in 1 week' });
    expect(ds.status).toBe(201);
    expect((await doc.post(`/api/clinical/visits/${visitId}/discharge-summary`).send({ summary_text: 'Second summary text here' })).status).toBe(409);
    expect((await doc.get(`/api/clinical/visits/${visitId}/discharge-summary.pdf`)).status).toBe(200);
    const nurse = await login('nurse.kim');
    expect((await nurse.post(`/api/clinical/visits/${visitId}/vitals`).send({ pulse_bpm: 70 })).status).toBe(409);
    const v = await doc.get(`/api/clinical/visits/${visitId}`);
    expect(v.body.status).toBe('discharged');
    expect(v.body.VitalSigns).toHaveLength(1);
    expect(v.body.Prescriptions).toHaveLength(2);
  });
});

describe('portal visibility', () => {
  it('a patient sees their own final notes only, and not other patients', async () => {
    const c = await client();
    const reg = await c.post('/api/portal/register').send({ email: 'carla@example.com', password: 'Portal#2026', accept_terms: true,
      existing: { mrn, date_of_birth: '1958-04-12', last_name: 'Diaz' } });
    expect(reg.status).toBe(201);
    const p = await login('carla@example.com', 'Portal#2026');
    const doc = await login('dr.smith');
    const v2 = (await doc.post('/api/clinical/visits').send({ patient_id: patientId, chief_complaint: 'Recheck' })).body.visit_id;
    await doc.post(`/api/clinical/visits/${v2}/notes`).send({ subjective: 'private draft' });
    const own = await p.get(`/api/clinical/visits/${v2}`);
    expect(own.status).toBe(200);
    expect(own.body.ClinicalNotes).toHaveLength(0);
    expect((await p.get(`/api/clinical/patients/${patientId}/summary`)).status).toBe(200);
    const fd = await login('frontdesk');
    const other = (await fd.post('/api/patients').send({ full_name: 'Other Person', date_of_birth: '1980-01-01', gender: 'male', phone: '5559990000' })).body.patient_id;
    expect((await p.get(`/api/clinical/patients/${other}/summary`)).status).toBe(403);
    expect((await p.post(`/api/clinical/visits/${v2}/vitals`).send({ pulse_bpm: 70 })).status).toBe(403);
  });
});
