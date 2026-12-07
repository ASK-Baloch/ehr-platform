import { Appointment, Patient, User } from '../src/models';
import { runAppointmentReminders } from '../src/services/reminders';
import { sentSms } from '../src/services/sms';
import { addDays, localToUtc, todayLocal } from '../src/utils/time';
import { client, closeDb, login, resetDb } from './helpers';

const TZ = 'America/New_York';
let doctorId: number, patientId: number, patient2: number;
const tomorrow = addDays(todayLocal(TZ), 1);
const at = (time: string, date = tomorrow) => localToUtc(date, time, TZ).toISOString();

beforeAll(async () => {
  await resetDb();
  const d: any = await User.findOne({ where: { username: 'dr.smith' } });
  doctorId = Number(d.user_id);
  const fd = await login('frontdesk');
  patientId = (await fd.post('/api/patients').send({ full_name: 'Ana Lopez', date_of_birth: '1970-03-03', gender: 'female', phone: '5552223333' })).body.patient_id;
  patient2 = (await fd.post('/api/patients').send({ full_name: 'Ben Ortiz', date_of_birth: '1965-05-05', gender: 'male', phone: '5554445555' })).body.patient_id;
});
afterAll(closeDb);

describe('availability and booking', () => {
  it('F-041: doctor publishes availability; slots are listed', async () => {
    const doc = await login('dr.smith');
    const r = await doc.post('/api/scheduling/availability').send({ dates: [tomorrow, addDays(tomorrow, 7), addDays(tomorrow, 14)], start_time: '09:00', end_time: '12:00', slot_minutes: 30 });
    expect(r.status).toBe(201);
    expect((await doc.post('/api/scheduling/availability').send({ dates: [tomorrow], start_time: '11:00', end_time: '13:00' })).status).toBe(409);
    const slots = (await doc.get(`/api/scheduling/slots?doctorId=${doctorId}&date=${tomorrow}`)).body;
    expect(slots).toHaveLength(6);
    expect(slots[0].time).toBe('09:00');
  });

  it('F-042/F-047: books a slot and blocks double-booking and out-of-hours times', async () => {
    const fd = await login('frontdesk');
    const r = await fd.post('/api/scheduling/appointments').send({ patient_id: patientId, doctor_user_id: doctorId, appointment_at: at('09:30'), reason: 'Follow-up' });
    expect(r.status).toBe(201);
    const dup = await fd.post('/api/scheduling/appointments').send({ patient_id: patient2, doctor_user_id: doctorId, appointment_at: at('09:30') });
    expect(dup.status).toBe(409);
    expect((await fd.post('/api/scheduling/appointments').send({ patient_id: patient2, doctor_user_id: doctorId, appointment_at: at('15:00') })).status).toBe(409);
    expect((await fd.post('/api/scheduling/appointments').send({ patient_id: patient2, doctor_user_id: doctorId, appointment_at: at('09:10') })).status).toBe(400);
    const slots = (await fd.get(`/api/scheduling/slots?doctorId=${doctorId}&date=${tomorrow}`)).body;
    expect(slots.find((s: any) => s.time === '09:30').available).toBe(false);
  });

  it('concurrent bookings for the same slot: exactly one wins', async () => {
    const fd = await login('frontdesk');
    const results = await Promise.all([patientId, patient2, patientId].map((p) =>
      fd.post('/api/scheduling/appointments').send({ patient_id: p, doctor_user_id: doctorId, appointment_at: at('10:00') })));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
  });

  it('F-049: recurring weekly appointments', async () => {
    const fd = await login('frontdesk');
    const r = await fd.post('/api/scheduling/appointments').send({ patient_id: patient2, doctor_user_id: doctorId, appointment_at: at('11:00'), recurrence: { frequency: 'weekly', count: 3 } });
    expect(r.status).toBe(201);
    expect(r.body).toHaveLength(3);
    expect(new Set(r.body.map((a: any) => a.recurrence_group_id)).size).toBe(1);
  });

  it('F-046: reschedule suggests free slots on conflict; cancel frees the slot', async () => {
    const fd = await login('frontdesk');
    const appt: any = await Appointment.findOne({ where: { patient_id: patientId, status: 'scheduled' }, order: [['appointment_at', 'ASC']] });
    const conflict = await fd.post(`/api/scheduling/appointments/${appt.appointment_id}/reschedule`).send({ appointment_at: at('11:00') });
    expect(conflict.status).toBe(409);
    expect(conflict.body.details.suggestions.length).toBeGreaterThan(0);
    expect((await fd.post(`/api/scheduling/appointments/${appt.appointment_id}/reschedule`).send({ appointment_at: at('11:30') })).status).toBe(200);
    expect((await fd.post(`/api/scheduling/appointments/${appt.appointment_id}/cancel`).send({ reason: 'Patient request' })).body.status).toBe('cancelled');
    expect((await fd.post(`/api/scheduling/appointments/${appt.appointment_id}/cancel`).send({})).status).toBe(409);
  });

  it('F-026: doctor sees own daily schedule; F-048 daily report + CSV', async () => {
    const doc = await login('dr.smith');
    const mine = (await doc.get(`/api/scheduling/appointments?date=${tomorrow}`)).body;
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((a: any) => a.doctor.user_id === doctorId)).toBe(true);
    const fd = await login('frontdesk');
    const rep = await fd.get(`/api/scheduling/reports/daily?date=${tomorrow}`);
    expect(rep.body.summary[0].doctor).toBe('Dr. Jordan Smith');
    const csv = await fd.get(`/api/scheduling/reports/daily?date=${tomorrow}&format=csv`);
    expect(csv.text.split('\n')[0]).toBe('Time,Doctor,MRN,Patient,Type,Status');
  });
});

describe('walk-ins and queue (F-044, F-045, F-050)', () => {
  it('registers walk-ins with queue numbers and estimated waits', async () => {
    const fd = await login('frontdesk');
    const w1 = await fd.post('/api/scheduling/appointments/walk-in').send({ patient_id: patientId, doctor_user_id: doctorId });
    const w2 = await fd.post('/api/scheduling/appointments/walk-in').send({ patient_id: patient2, doctor_user_id: doctorId });
    expect(w1.body.queue_number).toBe(1);
    expect(w2.body.queue_number).toBe(2);
    let q = (await fd.get(`/api/scheduling/queue?doctorId=${doctorId}`)).body;
    expect(q.map((x: any) => x.estimated_wait_minutes)).toEqual([0, 15]);
    const doc = await login('dr.smith');
    await doc.post(`/api/scheduling/appointments/${w1.body.appointment_id}/status`).send({ status: 'in_progress' });
    q = (await fd.get(`/api/scheduling/queue?doctorId=${doctorId}`)).body;
    expect(q[0].status).toBe('in_progress');
    expect(q[1].position).toBe(1);
    expect(q[1].estimated_wait_minutes).toBeGreaterThan(10);
    const display = (await fd.get('/api/scheduling/queue?display=1')).body;
    expect(JSON.stringify(display)).not.toContain('Lopez'); // only first name + initial on public screen
  });
});

describe('patient portal booking', () => {
  it('patient books for self only', async () => {
    const c = await client();
    await c.post('/api/portal/register').send({ email: 'p@example.com', password: 'Portal#2026', accept_terms: true, patient: { full_name: 'Pat Doe', date_of_birth: '1991-01-01', gender: 'female' } });
    await c.post('/api/auth/login').send({ identifier: 'p@example.com', password: 'Portal#2026' });
    const mine = await c.post('/api/scheduling/appointments').send({ doctor_user_id: doctorId, appointment_at: at('09:00', addDays(tomorrow, 7)) });
    expect(mine.status).toBe(201);
    expect((await c.post('/api/scheduling/appointments').send({ patient_id: patientId, doctor_user_id: doctorId, appointment_at: at('09:30', addDays(tomorrow, 7)) })).status).toBe(403);
    const list = (await c.get('/api/scheduling/appointments?upcoming=1')).body;
    expect(list).toHaveLength(1);
  });
});

describe('F-043 reminders', () => {
  it('sends one SMS reminder per upcoming appointment', async () => {
    const n = await runAppointmentReminders(new Date());
    expect(n).toBeGreaterThan(0);
    expect(sentSms.some((s) => s.to === '5554445555' && s.body.includes('Dr. Jordan Smith'))).toBe(true);
    expect(await runAppointmentReminders(new Date())).toBe(0);
    const p: any = await Patient.findByPk(patient2); void p;
  });
});
