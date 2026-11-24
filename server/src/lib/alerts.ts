/**
 * Student alerts (FR12) and their delivery through the channels each student chose (FR2):
 * in-app always, plus web push, SMS (Africa's Talking) and e-mail. Deliveries are queued, held
 * during the student's quiet hours, and sent by the background dispatcher.
 */
import webpush from 'web-push';
import { env } from '../config/env.js';
import { pool, query } from '../db/pool.js';
import { sendMail } from './mailer.js';

export type AlertType = 'RUNWAY_SHORT' | 'OVERSPEND' | 'ESSENTIAL_DUE' | 'SUPPORT_SUGGESTION' | 'LOAN_VOTE' | 'LOAN_UPDATE' | 'REPAYMENT_DUE' | 'PAYMENT';
export type Severity = 'INFO' | 'WARNING' | 'CRITICAL';
export interface NewAlert { type: AlertType; severity: Severity; message: string; planId?: string | null; subjectId?: string | null; day: string }

/** Raises an alert at most once per kind, subject and day; returns its id when it is new. */
export async function raiseAlert(userId: string, a: NewAlert): Promise<string | null> {
  const { rows: [row] } = await query<{ id: string }>(
    `INSERT INTO student_alerts (user_id, plan_id, type, severity, message, day, subject_id) VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT DO NOTHING RETURNING id`, [userId, a.planId ?? null, a.type, a.severity, a.message, a.day, a.subjectId ?? null]);
  if (row) await queueDeliveries(row.id, userId, a.severity);
  return row?.id ?? null;
}

// ---------------------------------------------------------------- quiet hours
const minutes = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number) as [number, number]; return h * 60 + m; };
export function nairobiMinutes(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Nairobi', hour: '2-digit', minute: '2-digit', hour12: false })
    .formatToParts(d).map((x) => [x.type, x.value]));
  return (Number(p.hour) % 24) * 60 + Number(p.minute);
}
/** Minutes to wait before sending, given quiet hours like 22:00-07:00 (which wrap past midnight). */
export function quietDelay(nowMin: number, start: string | null, end: string | null) {
  if (!start || !end) return 0;
  const s = minutes(start); const e = minutes(end);
  if (s === e) return 0;
  const inQuiet = s < e ? nowMin >= s && nowMin < e : nowMin >= s || nowMin < e;
  if (!inQuiet) return 0;
  return (e - nowMin + 1440) % 1440;
}

async function queueDeliveries(alertId: string, userId: string, _severity: Severity) {
  const { rows: [u] } = await query<{ alert_channels: string[]; quiet_start: string | null; quiet_end: string | null }>(
    `SELECT alert_channels, to_char(quiet_start, 'HH24:MI') AS quiet_start, to_char(quiet_end, 'HH24:MI') AS quiet_end FROM users WHERE id = $1`, [userId]);
  if (!u) return;
  const wait = quietDelay(nairobiMinutes(), u.quiet_start, u.quiet_end);
  for (const ch of u.alert_channels.filter((c) => c !== 'in_app')) {
    await query(
      `INSERT INTO alert_deliveries (alert_id, channel, send_after) VALUES ($1, $2, now() + make_interval(mins => $3))
       ON CONFLICT (alert_id, channel) DO NOTHING`, [alertId, ch, wait]);
  }
}

// ---------------------------------------------------------------- channel adapters
type Outcome = { status: 'sent' | 'logged' | 'skipped' | 'failed'; detail: string };
export const smsConfigured = () => !!(env.AT_USERNAME && env.AT_API_KEY);
export const pushConfigured = () => !!(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY);
if (pushConfigured()) webpush.setVapidDetails(env.VAPID_SUBJECT, env.VAPID_PUBLIC_KEY!, env.VAPID_PRIVATE_KEY!);

/** Africa's Talking SMS; the username "sandbox" uses their simulator, so no real SMS is sent. */
export async function sendSms(to: string, message: string): Promise<Outcome> {
  if (env.isTest) return { status: 'logged', detail: 'test' };
  if (!smsConfigured()) return { status: 'skipped', detail: 'SMS is not set up (AT_USERNAME, AT_API_KEY)' };
  const host = env.AT_USERNAME === 'sandbox' ? 'https://api.sandbox.africastalking.com' : 'https://api.africastalking.com';
  const body = new URLSearchParams({ username: env.AT_USERNAME!, to, message });
  if (env.AT_SENDER_ID) body.set('from', env.AT_SENDER_ID);
  const r = await fetch(`${host}/version1/messaging`, {
    method: 'POST', headers: { apiKey: env.AT_API_KEY!, Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body, signal: AbortSignal.timeout(15_000),
  });
  const j = (await r.json().catch(() => null)) as { SMSMessageData?: { Recipients?: { status: string }[] } } | null;
  const st = j?.SMSMessageData?.Recipients?.[0]?.status ?? `HTTP ${r.status}`;
  return r.ok && st === 'Success' ? { status: 'sent', detail: st } : { status: 'failed', detail: st };
}

async function sendPush(userId: string, title: string, body: string): Promise<Outcome> {
  if (env.isTest) return { status: 'logged', detail: 'test' };
  if (!pushConfigured()) return { status: 'skipped', detail: 'Push is not set up (VAPID keys)' };
  const { rows } = await query<{ id: string; endpoint: string; p256dh: string; auth: string }>(
    'SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = $1', [userId]);
  if (!rows.length) return { status: 'skipped', detail: 'No phone has turned on notifications' };
  let sent = 0;
  for (const s of rows) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        JSON.stringify({ title, body, url: '/alerts' }), { TTL: 86_400 });
      sent++;
    } catch (e) {
      // the browser unsubscribed: forget this endpoint
      if ([404, 410].includes((e as { statusCode?: number }).statusCode ?? 0)) await query('DELETE FROM push_subscriptions WHERE id = $1', [s.id]);
    }
  }
  return sent ? { status: 'sent', detail: `${sent} device(s)` } : { status: 'failed', detail: 'No device accepted the notification' };
}

const TITLES: Record<string, string> = {
  RUNWAY_SHORT: 'Money running short', OVERSPEND: 'Spending this week', ESSENTIAL_DUE: 'Essential due soon',
  SUPPORT_SUGGESTION: 'Support is available', LOAN_VOTE: 'A group member needs your vote', LOAN_UPDATE: 'Loan update',
  REPAYMENT_DUE: 'Loan repayment due', PAYMENT: 'M-Pesa payment',
};

/** Sends queued deliveries that are due. Rows are locked so two server instances never send twice. */
export async function dispatchDueAlerts(limit = 50) {
  const client = await pool.connect();
  let done = 0;
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<{ id: string; channel: 'push' | 'sms' | 'email'; user_id: string; type: string; message: string; email: string; phone: string | null; status: string }>(
      `SELECT d.id, d.channel, a.user_id, a.type, a.message, u.email, u.phone, u.status
         FROM alert_deliveries d JOIN student_alerts a ON a.id = d.alert_id JOIN users u ON u.id = a.user_id
        WHERE d.status = 'queued' AND d.send_after <= now()
        ORDER BY d.send_after LIMIT $1 FOR UPDATE OF d SKIP LOCKED`, [limit]);
    for (const d of rows) {
      const title = TITLES[d.type] ?? 'PesaFlex';
      let out: Outcome;
      try {
        if (d.status !== 'active') out = { status: 'skipped', detail: 'Account is not active' };
        else if (d.channel === 'email') {
          const r = await sendMail({ to: d.email, subject: `PesaFlex: ${title}`, text: `${d.message}\n\nOpen PesaFlex: ${env.APP_URL}/alerts\n\nYou can change how PesaFlex contacts you under Profile.` });
          out = { status: r === 'sent' ? 'sent' : r === 'logged' ? 'logged' : 'skipped', detail: r };
        } else if (d.channel === 'sms') {
          out = d.phone ? await sendSms(d.phone, `PesaFlex: ${d.message}`.slice(0, 300)) : { status: 'skipped', detail: 'No phone number on the account' };
        } else out = await sendPush(d.user_id, title, d.message);
      } catch (e) { out = { status: 'failed', detail: (e as Error).message.slice(0, 200) }; }
      await client.query(`UPDATE alert_deliveries SET status = $2, detail = $3, sent_at = now() WHERE id = $1`, [d.id, out.status, out.detail]);
      done++;
    }
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { client.release(); }
  return done;
}
