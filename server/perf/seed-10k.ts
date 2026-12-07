/**
 * N-004: loads 10,000 synthetic patients (with records, visits, vitals and diagnoses) for performance checks.
 * Usage: npx tsx perf/seed-10k.ts [count]   — run against a dev/staging database, never production.
 */
import { isProd } from '../src/config';
import { sequelize } from '../src/db';
import { MedicalRecord, Patient, ProblemListItem, User, Visit, VitalSign } from '../src/models';

const FIRST = ['James', 'Mary', 'Robert', 'Patricia', 'John', 'Jennifer', 'Michael', 'Linda', 'David', 'Elizabeth', 'William', 'Barbara', 'Maria', 'Jose', 'Wei', 'Aisha', 'Fatima', 'Ahmed', 'Sofia', 'Liam'];
const LAST = ['Smith', 'Johnson', 'Williams', 'Brown', 'Jones', 'Garcia', 'Miller', 'Davis', 'Rodriguez', 'Martinez', 'Hernandez', 'Lopez', 'Wilson', 'Anderson', 'Thomas', 'Taylor', 'Moore', 'Khan', 'Nguyen', 'Patel'];
const ICD = [['I10', 'Essential (primary) hypertension'], ['E11.9', 'Type 2 diabetes mellitus without complications'], ['J06.9', 'Acute upper respiratory infection, unspecified'], ['M54.5', 'Low back pain'], ['F41.1', 'Generalized anxiety disorder'], ['E78.5', 'Hyperlipidemia, unspecified'], ['J45.909', 'Unspecified asthma, uncomplicated']];
const STATES = ['NY', 'CA', 'TX', 'FL', 'IL', 'PA', 'OH', 'GA'];
const pick = <T>(a: T[], i: number) => a[i % a.length];

(async () => {
  if (isProd) throw new Error('Synthetic patients must never be loaded in production');
  const count = Number(process.argv[2] ?? 10_000);
  const doctor: any = await User.findOne({ where: { username: 'dr.smith' } });
  const nurse: any = await User.findOne({ where: { username: 'nurse.kim' } });
  const t0 = Date.now();
  const base = 20_000_000 + Math.floor(Math.random() * 1000) * 100_000;
  for (let start = 0; start < count; start += 1000) {
    const n = Math.min(1000, count - start);
    const patients: any[] = await Patient.bulkCreate(Array.from({ length: n }, (_, k) => {
      const i = start + k;
      return { mrn: String(base + i), full_name: `${pick(FIRST, i * 7)} ${pick(LAST, i * 13)} ${i}`, date_of_birth: `${1930 + (i % 90)}-${String(1 + (i % 12)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}`,
        gender: i % 2 ? 'female' : 'male', phone: `555${String(1_000_000 + i).slice(-7)}`, email: `perf${base + i}@example.org`, state: pick(STATES, i), zip: String(10000 + (i * 37) % 89999), category: 'OPD' };
    }), { returning: true });
    const records: any[] = await MedicalRecord.bulkCreate(patients.map((p) => ({ patient_id: p.patient_id })), { returning: true });
    const ago = (i: number) => new Date(Date.now() - (i % 365) * 86_400_000);
    const visits: any[] = await Visit.bulkCreate(records.map((r, k) => ({ record_id: r.record_id, doctor_user_id: doctor.user_id, visit_type: k % 10 === 0 ? 'Emergency' : 'OPD', status: 'completed', chief_complaint: 'Routine check', created_at: ago(start + k), updated_at: ago(start + k) })), { returning: true, silent: true } as any);
    await VitalSign.bulkCreate(visits.map((v, k) => ({ visit_id: v.visit_id, recorded_by: nurse.user_id, blood_pressure: `${110 + (k % 40)}/${70 + (k % 20)}`, pulse_bpm: 60 + (k % 40), temperature_c: 36.5, spo2_percent: 95 + (k % 5) })));
    await ProblemListItem.bulkCreate(patients.filter((_, k) => k % 3 === 0).map((p, k) => { const [code, description] = pick(ICD, k); return { patient_id: p.patient_id, icd10_code: code, description, recorded_by: doctor.user_id, created_at: ago(k * 3), updated_at: ago(k * 3) }; }), { silent: true } as any);
    process.stdout.write(`\r${start + n}/${count} patients`);
  }
  console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)} s. Total patients: ${await Patient.count()}`);
  await sequelize.close();
})().catch((e) => { console.error(e); process.exit(1); });
