import nodemailer from 'nodemailer';
import { env } from '../config/env.js';

export interface Mail { to: string; subject: string; text: string }

/** Messages "sent" in test runs, so tests can read reset links. Never used outside NODE_ENV=test. */
export const testOutbox: Mail[] = [];

const transport = env.SMTP_URL ? nodemailer.createTransport(env.SMTP_URL) : null;
export const mailConfigured = () => transport !== null;

/**
 * Sends an e-mail. Without SMTP_URL nothing leaves the server: in development the message is
 * printed to the console so links can be used locally; in production it is skipped with a warning
 * that never includes the message body (which may hold a reset link).
 */
export async function sendMail(mail: Mail): Promise<'sent' | 'logged' | 'skipped'> {
  if (env.isTest) { testOutbox.push(mail); return 'logged'; }
  if (transport) {
    await transport.sendMail({ from: env.MAIL_FROM, ...mail });
    return 'sent';
  }
  if (!env.isProd) {
    console.log(`\n[mail → ${mail.to}] ${mail.subject}\n${mail.text}\n`);
    return 'logged';
  }
  console.warn(`[mail] SMTP_URL is not set; "${mail.subject}" to ${mail.to.replace(/(.).+@/, '$1***@')} was not sent`);
  return 'skipped';
}
