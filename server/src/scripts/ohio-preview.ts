// Synthetic Columbus-area outpatient records. Never use real contact information.
const roster = [
  ['Grace Mitchell', '1986-04-18', 'female'], ['Marcus Brooks', '1972-11-02', 'male'],
  ['Elena Rivera', '1995-09-27', 'female'], ['Caleb Nguyen', '2001-07-12', 'male'],
  ['Denise Walker', '1954-02-19', 'female'], ['Owen Sullivan', '1989-05-08', 'male'],
  ['Maya Patel', '1991-06-23', 'female'], ['James Whitaker', '1949-10-15', 'male'],
  ['Brianna Hayes', '2003-01-06', 'female'], ['Isaac Bennett', '1967-03-11', 'male'],
  ['Lydia Park', '1979-08-29', 'female'], ['Daniel Morales', '1998-12-20', 'male'],
  ['Nora Campbell', '1961-05-09', 'female'], ['Andre Coleman', '1982-10-06', 'male'],
  ['Jasmine Ellis', '1996-02-14', 'female'], ['Ethan Price', '1974-07-30', 'male'],
  ['Caroline Reed', '1957-12-03', 'female'], ['Noah Hassan', '2004-04-02', 'male'],
  ['Tessa Walsh', '1988-09-13', 'female'], ['Raymond Foster', '1951-06-21', 'male'],
  ['Avery Chen', '1999-11-08', 'non-binary'], ['Julian Ortiz', '1992-03-16', 'male'],
  ['Simone Carter', '1984-08-04', 'female'], ['Peter Novak', '1965-01-25', 'male'],
];
const towns = [['Columbus','43215'], ['Dublin','43017'], ['Westerville','43081'],
  ['Gahanna','43230'], ['Grove City','43123'], ['Hilliard','43026']];

export const patients = roster.map(([full_name, date_of_birth, gender], i) => {
  const [city, zip] = towns[i % towns.length];
  return { full_name, date_of_birth, gender, mrn: String(90710001 + i),
    city, zip, state: 'OH', preferred_language: 'en',
    email: full_name.toLowerCase().replace(' ', '.') + '@example.org',
    phone: '+161455501' + String(i).padStart(2, '0') };
});

export function contact(patient_id: number, i: number) {
  const given = ['Jordan','Leslie','Casey','Taylor','Morgan','Cameron','Sam','Devon'];
  return { patient_id, name: given[i % given.length] + ' ' + patients[i].full_name.split(' ')[1],
    relationship: ['Sibling','Spouse','Cousin'][i % 3], phone: '+161455501' + (50 + i) };
}

export function coverage(patient_id: number, i: number) {
  if (i % 6 === 5) return []; // self-pay
  const plans = ['Buckeye Valley PPO', 'Scioto Family Health', 'Midwest Choice HMO'];
  return [{ patient_id, provider_name: plans[i % plans.length] + ' (Demo)',
    policy_number: 'DEMO-OH-' + patients[i].mrn, group_number: 'DEMO-' + (101 + i % 3),
    subscriber_name: patients[i].full_name, subscriber_relationship: 'self', is_primary: true }];
}

import { addDays, localToUtc, todayLocal } from '../utils/time';

export function clinicSchedule(patientIds: number[], doctors: number[]) {
  const zone = 'America/New_York';
  const now = new Date();
  let date = todayLocal(zone);
  const reasons = ['Annual physical', 'Follow-up visit', 'New patient consultation', 'Medication review'];
  return patientIds.map((patient_id, i) => {
    const slot = Math.floor(i / doctors.length) % 4;
    if (i && !(i % (4 * doctors.length))) date = addDays(date, 1);
    while ([0, 6].includes(new Date(date).getUTCDay()) || /-(12-25|01-01)$/.test(date)
      || localToUtc(date, '10:00', zone) <= now) date = addDays(date, 1);
    return { patient_id, doctor_user_id: doctors[i % doctors.length],
      appointment_at: localToUtc(date, (10 + slot) + ':00', zone),
      duration_minutes: 30, status: 'scheduled', reason: reasons[(i + slot) % reasons.length] };
  });
}

import { randomBytes } from 'node:crypto';
import { hashPassword } from '../utils/password';
import { Appointment, Department, EmergencyContact, MedicalRecord, Patient, PatientInsurance,
  Role, User, sequelize } from '../models';

// Run with tsx src/scripts/ohio-preview.ts --empty-demo against a fresh demo database only.
async function loadPreview() {
  if (process.env.NODE_ENV !== 'demo' || process.argv[2] !== '--empty-demo') {
    throw new Error('Set NODE_ENV=demo and specify --empty-demo');
  }
  const password_hash = await hashPassword(randomBytes(32).toString('hex'));
  await sequelize.transaction(async transaction => {
    const options = { transaction };
    await sequelize.query('LOCK TABLE patient IN SHARE ROW EXCLUSIVE MODE', options);
    if (await Patient.count(options)) throw new Error('Preview already contains patients');
    const role = await Role.findOne({ where: { code: 'doctor' }, ...options, rejectOnEmpty: true });
    const department = await Department.create({ name: 'Family Medicine' }, options);
    const doctors = await User.bulkCreate(['Rachel Monroe', 'Anthony Davis'].map((name, i) => ({
      full_name: name, username: 'demo.doctor' + i, email: 'demo.doctor' + i + '@example.org',
      department_id: department.get('department_id'), role_id: role.get('role_id'),
      specialty: 'Family Medicine', password_hash, password_changed_at: new Date(),
    })), options);
    const rows = await Patient.bulkCreate(patients, options);
    const ids = rows.map(row => Number(row.get('patient_id')));
    await MedicalRecord.bulkCreate(ids.map(patient_id => ({ patient_id })), options);
    await EmergencyContact.bulkCreate(ids.map(contact), options);
    await PatientInsurance.bulkCreate(ids.flatMap(coverage), options);
    await Appointment.bulkCreate(clinicSchedule(ids, doctors.map(d => Number(d.get('user_id')))), options);
  });
}

if (require.main === module) {
  loadPreview().then(() => console.log('Ohio preview loaded')).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  }).finally(() => sequelize.close());
}
