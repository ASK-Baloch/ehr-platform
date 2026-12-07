import nodemailer from 'nodemailer';
import { config, isTest } from '../config';
import { OutboundMessage } from '../models';

const transport = config.smtpUrl ? nodemailer.createTransport(config.smtpUrl) : null;
export const sentMail: { to: string; subject: string; text: string }[] = []; // inspected by tests
export const REDACTED = '[redacted: contains a secret link]';

/** Sends one email. Throws on failure. Without SMTP_URL, messages are logged instead of sent. */
export async function transmitEmail(to: string, subject: string, text: string) {
  if (transport) await transport.sendMail({ from: config.mailFrom, to, subject, text });
  else if (isTest) sentMail.push({ to, subject, text });
  else console.log(`[email:dev] to=${to} subject="${subject}"\n${text}`);
}

/** Email adapter (spec 2.5.3: SendGrid/SMTP). Every attempt is logged; failures are retried by the delivery job (except redacted secrets). */
export async function sendEmail(to: string, subject: string, text: string, related?: { type: string; id: string | number }, opts: { redactBody?: boolean } = {}) {
  let status = 'sent'; let error: string | null = null;
  try { await transmitEmail(to, subject, text); } catch (e: any) { status = 'failed'; error = String(e?.message ?? e); }
  await OutboundMessage.create({ channel: 'email', recipient: to, subject, body: opts.redactBody ? REDACTED : text, status, error, related_type: related?.type, related_id: related ? String(related.id) : null, last_attempt_at: new Date() });
  return status === 'sent';
}
