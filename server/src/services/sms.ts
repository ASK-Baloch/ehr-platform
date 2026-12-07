import { isTest } from '../config';
import { OutboundMessage } from '../models';

export const sentSms: { to: string; body: string }[] = [];
/** Test hook: make the next deliveries fail, to exercise the retry path (UC-22 alt 1). */
export const smsTestControl = { failNext: 0 };

/** Sends one SMS. Throws on failure. Without TWILIO_* settings, messages are logged instead of sent. */
export async function transmitSms(to: string, body: string) {
  if (isTest && smsTestControl.failNext > 0) { smsTestControl.failNext--; throw new Error('Simulated gateway failure'); }
  const sid = process.env.TWILIO_ACCOUNT_SID, token = process.env.TWILIO_AUTH_TOKEN, from = process.env.TWILIO_FROM;
  if (sid && token && from) {
    const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: 'POST',
      headers: { Authorization: 'Basic ' + Buffer.from(`${sid}:${token}`).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ To: to, From: from, Body: body }),
    });
    if (!r.ok) throw new Error(`Twilio ${r.status}`);
  } else if (isTest) sentSms.push({ to, body });
  else console.log(`[sms:dev] to=${to} ${body}`);
}

/** SMS adapter (spec 2.5.3: Twilio). Every attempt is logged in outbound_message; failures are retried by the delivery job. */
export async function sendSms(to: string, body: string, related?: { type: string; id: string | number }) {
  let status = 'sent'; let error: string | null = null;
  try { await transmitSms(to, body); } catch (e: any) { status = 'failed'; error = String(e?.message ?? e); }
  await OutboundMessage.create({ channel: 'sms', recipient: to, body, status, error, related_type: related?.type, related_id: related ? String(related.id) : null, last_attempt_at: new Date() });
  return status === 'sent';
}
