import { Op } from 'sequelize';
import { Appointment, Notification, Patient, User } from '../models';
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
    if (a.Patient.phone) await sendSms(a.Patient.phone, text, { type: 'Appointment', id: a.appointment_id });
    if (a.Patient.email) await sendEmail(a.Patient.email, `Appointment reminder — ${when}`, text, { type: 'Appointment', id: a.appointment_id });
    if (a.Patient.user_id) {
      const n: any = await Notification.create({ user_id: a.Patient.user_id, type: 'appointment_reminder', message: text, link: '/portal' });
      emitToUser(Number(a.Patient.user_id), 'notification', n.toJSON());
    }
    await a.update({ reminder_sent_at: new Date() });
    sent++;
  }
  return sent;
}

let timer: NodeJS.Timeout | null = null;
export function startJobs() {
  if (timer) return;
  const tick = () => runAppointmentReminders().catch((e) => console.error('reminder job failed', e));
  timer = setInterval(tick, 5 * 60_000);
  setTimeout(tick, 10_000);
  // inventory alerts: at most one per pharmacist per day (dedupe inside the job)
  const inv = () => import('../routes/pharmacy').then((m) => m.runInventoryAlerts()).catch((e) => console.error('inventory alert job failed', e));
  setInterval(inv, 60 * 60_000); setTimeout(inv, 30_000);
  const dues = () => import('../routes/billing').then((m) => m.runPaymentReminders()).catch((e) => console.error('payment reminder job failed', e));
  setInterval(dues, 6 * 60 * 60_000); setTimeout(dues, 60_000);
}
