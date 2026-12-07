import { Op } from 'sequelize';
import { Appointment, ClinicalNote, MedicalRecord, Notification, Patient, User, Visit } from '../models';
import { consentAllows } from './consent';
import { every } from './jobs';
import { getSetting } from './settings';
import { sendEmail } from './mailer';
import { sendSms } from './sms';
import { emitToUser } from './realtime';
import { utcToLocal } from '../utils/time';

/** F-043 / UC-22: send SMS + email (+ in-app) reminders for appointments starting within the configured window. */
export async function runAppointmentReminders(now = new Date()) {
  const hours = await getSetting<number>('appointments.reminder_hours_before');
  const zone = await getSetting<string>('facility.timezone');
  const facility = await getSetting<string>('facility.name');
  const due: any[] = await Appointment.findAll({
    where: { status: 'scheduled', reminder_sent_at: null, appointment_at: { [Op.gt]: now, [Op.lte]: new Date(now.getTime() + hours * 3_600_000) } },
    include: [Patient, { model: User, as: 'doctor', attributes: ['full_name'] }],
  });
  let sent = 0;
  for (const a of due) {
    const { date, time } = utcToLocal(new Date(a.appointment_at), zone);
    const when = `${new Date(date + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })} at ${time}`;
    // Minimum necessary: no diagnosis or reason in reminders.
    const text = `Reminder: you have an appointment with ${a.doctor.full_name} at ${facility} on ${when}. Reply or call to reschedule.`;
    // F-082: honour the patient's communication consents.
    if (a.Patient.phone && await consentAllows(a.Patient.patient_id, 'sms_communication')) await sendSms(a.Patient.phone, text, { type: 'Appointment', id: a.appointment_id });
    if (a.Patient.email && await consentAllows(a.Patient.patient_id, 'email_communication')) await sendEmail(a.Patient.email, `Appointment reminder — ${when}`, text, { type: 'Appointment', id: a.appointment_id });
    if (a.Patient.user_id) {
      const n: any = await Notification.create({ user_id: a.Patient.user_id, type: 'appointment_reminder', message: text, link: '/portal' });
      emitToUser(Number(a.Patient.user_id), 'notification', n.toJSON());
    }
    await a.update({ reminder_sent_at: new Date() });
    sent++;
  }
  return sent;
}

/**
 * 1.5.6 Patient follow-up communication: when a finalized note asks for a follow-up that falls due within the
 * configured window and the patient has nothing booked, remind them to book (SMS, email, portal), once per note.
 */
export async function runFollowUpReminders(now = new Date()) {
  const days = await getSetting<number>('followup.reminder_days_before');
  const facility = await getSetting<string>('facility.name');
  const zone = await getSetting<string>('facility.timezone');
  const notes: any[] = await ClinicalNote.findAll({
    where: { status: 'final', follow_up_reminded_at: null, follow_up_at: { [Op.gt]: new Date(now.getTime() - 86_400_000), [Op.lte]: new Date(now.getTime() + days * 86_400_000) } },
    include: [{ model: Visit, include: [{ model: MedicalRecord, include: [Patient] }, { model: User, as: 'doctor', attributes: ['full_name', 'user_id'] }] }],
  });
  let sent = 0;
  for (const n of notes) {
    const p = n.Visit?.MedicalRecord?.Patient; if (!p) continue;
    const booked = await Appointment.count({ where: { patient_id: p.patient_id, status: { [Op.in]: ['scheduled', 'checked_in'] }, appointment_at: { [Op.gte]: now } } });
    if (!booked) {
      const due = utcToLocal(new Date(n.follow_up_at), zone).date;
      const doctor = n.Visit.doctor?.full_name ?? 'your doctor';
      const text = `${facility}: ${doctor} asked to see you again around ${new Date(due + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}. Please book a follow-up visit in the patient portal or call us.`;
      if (p.phone && await consentAllows(p.patient_id, 'sms_communication')) await sendSms(p.phone, text, { type: 'FollowUp', id: n.note_id });
      if (p.email && await consentAllows(p.patient_id, 'email_communication')) await sendEmail(p.email, 'Time to book your follow-up visit', text, { type: 'FollowUp', id: n.note_id });
      if (p.user_id) {
        const note: any = await Notification.create({ user_id: p.user_id, type: 'follow_up', message: text, link: '/portal' });
        emitToUser(Number(p.user_id), 'notification', note.toJSON());
      }
      sent++;
    }
    await n.update({ follow_up_reminded_at: now });
  }
  return { sent };
}

let started = false;
/** Background jobs. Each runs on one API instance at a time (advisory lock), so replicas can scale out (N-016). */
export function startJobs() {
  if (started) return;
  started = true;
  const MIN = 60_000;
  every('appointment-reminders', 5 * MIN, 10_000, () => runAppointmentReminders());
  every('follow-up-reminders', 60 * MIN, 45_000, () => runFollowUpReminders());
  every('inventory-alerts', 60 * MIN, 30_000, () => import('../routes/pharmacy').then((m) => m.runInventoryAlerts()));
  every('payment-reminders', 6 * 60 * MIN, MIN, () => import('../routes/billing').then((m) => m.runPaymentReminders()));
  every('delivery-retry', 5 * MIN, 90_000, () => import('./delivery').then((m) => m.retryFailedDeliveries()));
  every('security-scan', 5 * MIN, 20_000, () => import('./security-monitor').then((m) => m.scanSuspiciousAccess()));
  every('daily-backup', 60 * MIN, 2 * MIN, () => import('./backup').then((m) => m.maybeRunScheduledBackup()));
  every('retention', 24 * 60 * MIN, 5 * MIN, () => import('./retention').then((m) => m.runRetention()));
}
