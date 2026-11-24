import { query } from '../db/pool.js';
import { env } from '../config/env.js';
import { sendMail } from './mailer.js';

export const NOTIFICATION_KINDS = ['new_user', 'failed_transaction', 'suspicious_activity', 'system_error', 'admin_event', 'support_ticket'] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

interface Notice {
  kind: NotificationKind;
  severity?: 'info' | 'warning' | 'critical';
  title: string;
  body?: string;
  target?: { type: string; id: string };
  /** Collapse repeats: skip if the same key was raised within this many minutes. */
  throttle?: { key: string; minutes: number };
}

const recent = new Map<string, number>();

/** Raise a staff notification and e-mail staff who opted in for this kind. Never throws. */
export async function notify(n: Notice) {
  try {
    if (n.throttle) {
      const last = recent.get(n.throttle.key) ?? 0;
      if (Date.now() - last < n.throttle.minutes * 60_000) return;
      recent.set(n.throttle.key, Date.now());
    }
    await query(
      `INSERT INTO admin_notifications (kind, severity, title, body, target_type, target_id) VALUES ($1, $2, $3, $4, $5, $6)`,
      [n.kind, n.severity ?? 'info', n.title, n.body ?? '', n.target?.type ?? null, n.target?.id ?? null]);
    const { rows } = await query<{ email: string }>(
      `SELECT u.email FROM admin_notification_prefs p JOIN users u ON u.id = p.staff_id
        WHERE p.kind = $1 AND p.email AND u.status = 'active' AND u.role IN ('super_admin', 'admin', 'support')`, [n.kind]);
    for (const r of rows) {
      await sendMail({ to: r.email, subject: `[PesaFlex] ${n.title}`, text: `${n.body ?? ''}\n\nOpen the admin portal: ${env.APP_URL}/admin/notifications` });
    }
  } catch (e) {
    if (!env.isTest) console.error('[notify] failed', e);
  }
}
