import nodemailer from 'nodemailer';
import { config, isTest } from '../config';
import { OutboundMessage } from '../models';

const transport = config.smtpUrl ? nodemailer.createTransport(config.smtpUrl) : null;
export const sentMail: { to: string; subject: string; text: string }[] = []; // inspected by tests

/** Email adapter (spec 2.5.3: SendGrid/SMTP). Without SMTP_URL, messages are logged instead of sent. */
export async function sendEmail(to: string, subject: string, text: string, related?: { type: string; id: string | number }, opts: { redactBody?: boolean } = {}) {
  let status = 'sent'; let error: string | null = null;
  try {
    if (transport) await transport.sendMail({ from: config.mailFrom, to, subject, text });
    else if (isTest) sentMail.push({ to, subject, text });
    else console.log(`[email:dev] to=${to} subject="${subject}"\n${text}`);
  } catch (e: any) { status = 'failed'; error = String(e?.message ?? e); }
  await OutboundMessage.create({ channel: 'email', recipient: to, subject, body: opts.redactBody ? '[redacted: contains a secret link]' : text, status, error, related_type: related?.type, related_id: related ? String(related.id) : null });
  return status === 'sent';
}
