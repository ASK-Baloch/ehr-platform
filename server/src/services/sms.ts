import { isTest } from '../config';
import { OutboundMessage } from '../models';

export const sentSms: { to: string; body: string }[] = [];

/** SMS adapter (spec 2.5.3: Twilio). Without TWILIO_* settings, messages are logged instead of sent. */
export async function sendSms(to: string, body: string, related?: { type: string; id: string | number }) {
  const sid = process.env.TWILIO_ACCOUNT_SID, token = process.env.TWILIO_AUTH_TOKEN, from = process.env.TWILIO_FROM;
  let status = 'sent'; let error: string | null = null;
  try {
    if (sid && token && from) {
      const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
        method: 'POST',
        headers: { Authorization: 'Basic ' + Buffer.from(`${sid}:${token}`).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ To: to, From: from, Body: body }),
      });
      if (!r.ok) throw new Error(`Twilio ${r.status}`);
    } else if (isTest) sentSms.push({ to, body });
    else console.log(`[sms:dev] to=${to} ${body}`);
  } catch (e: any) { status = 'failed'; error = String(e?.message ?? e); }
  await OutboundMessage.create({ channel: 'sms', recipient: to, body, status, error, related_type: related?.type, related_id: related ? String(related.id) : null });
  return status === 'sent';
}
