import { Op } from 'sequelize';
import { OutboundMessage } from '../models';
import { transmitSms } from './sms';
import { REDACTED, transmitEmail } from './mailer';
import { getSetting } from './settings';

/** UC-22 alt 1: retry one failed SMS/email delivery. Messages whose body was redacted (secret links) can't be resent. */
export async function retryDelivery(row: any) {
  if (row.status === 'sent') return row;
  if (row.body === REDACTED) { await row.update({ status: 'abandoned', error: 'Contains a one-time secret; the user must request it again' }); return row; }
  try {
    if (row.channel === 'sms') await transmitSms(row.recipient, row.body);
    else await transmitEmail(row.recipient, row.subject ?? '', row.body);
    await row.update({ status: 'sent', error: null, attempts: row.attempts + 1, last_attempt_at: new Date() });
  } catch (e: any) {
    const max = await getSetting<number>('notifications.max_delivery_attempts');
    await row.update({ status: row.attempts + 1 >= max ? 'abandoned' : 'failed', error: String(e?.message ?? e), attempts: row.attempts + 1, last_attempt_at: new Date() });
  }
  return row;
}

/** Background job: retry failed deliveries from the last 3 days, with back-off (15 min × attempts). */
export async function retryFailedDeliveries(now = new Date()) {
  const rows: any[] = await OutboundMessage.findAll({ where: { status: 'failed', created_at: { [Op.gt]: new Date(now.getTime() - 3 * 86_400_000) } }, limit: 200 });
  let retried = 0;
  for (const r of rows) {
    const last = r.last_attempt_at ? new Date(r.last_attempt_at).getTime() : 0;
    if (now.getTime() - last < 15 * 60_000 * r.attempts) continue;
    await retryDelivery(r); retried++;
  }
  return { retried };
}
