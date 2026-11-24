import { Router } from 'express';
import { query } from '../../db/pool.js';
import { mailConfigured } from '../../lib/mailer.js';
import { requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { can } from '../../../../shared/permissions.js';
import { type Paged } from '../../../../shared/schemas.js';
import {
  NOTIFICATION_KIND_LABELS, notificationPrefsInput, notificationQuery,
  type NotificationKind, type NotificationPrefs, type NotificationRow,
} from '../../../../shared/admin.js';
import { z } from 'zod';

/** Staff notification feed with per-person read state and preferences. */
export const notificationsRouter = Router();
const KINDS = Object.keys(NOTIFICATION_KIND_LABELS) as NotificationKind[];

/**
 * Which kinds this staff member sees: their in-app preference, and security/system alerts only
 * for staff who can act on them.
 */
async function visibleKinds(staffId: string, role: Parameters<typeof can>[0]) {
  const { rows } = await query<{ kind: NotificationKind; in_app: boolean }>(
    'SELECT kind, in_app FROM admin_notification_prefs WHERE staff_id = $1', [staffId]);
  const off = new Set(rows.filter((r) => !r.in_app).map((r) => r.kind));
  return KINDS.filter((k) => {
    if (off.has(k)) return false;
    if (k === 'suspicious_activity' || k === 'system_error') return can(role, 'users.manage') || can(role, 'security.view');
    if (k === 'failed_transaction') return can(role, 'transactions.view');
    if (k === 'admin_event') return can(role, 'audit.view') || can(role, 'users.manage');
    return true;
  });
}

notificationsRouter.get('/', requirePermission('notifications.view'), validate({ query: notificationQuery }), async (req, res, next) => {
  try {
    const f = req.query as unknown as { unread?: 'true' | 'false'; page: number; pageSize: number };
    const kinds = await visibleKinds(req.user!.id, req.user!.role);
    const unread = f.unread === 'true' ? 'AND r.notification_id IS NULL' : '';
    const base = `FROM admin_notifications n LEFT JOIN admin_notification_reads r ON r.notification_id = n.id AND r.staff_id = $1
                  WHERE n.kind = ANY($2::text[]) ${unread}`;
    const { rows: [cnt] } = await query<{ n: number }>(`SELECT count(*)::int AS n ${base}`, [req.user!.id, kinds]);
    const { rows } = await query<NotificationRow>(
      `SELECT n.id::int, n.kind, n.severity, n.title, n.body, n.target_type AS "targetType", n.target_id AS "targetId",
              n.created_at AS "createdAt", r.notification_id IS NOT NULL AS read
         ${base} ORDER BY n.id DESC LIMIT $3 OFFSET $4`, [req.user!.id, kinds, f.pageSize, (f.page - 1) * f.pageSize]);
    const body: Paged<NotificationRow> = { items: rows, total: cnt!.n, page: f.page, pageSize: f.pageSize };
    res.json(body);
  } catch (e) { next(e); }
});

notificationsRouter.get('/unread-count', requirePermission('notifications.view'), async (req, res, next) => {
  try {
    const kinds = await visibleKinds(req.user!.id, req.user!.role);
    const { rows: [r] } = await query<{ n: number; critical: number }>(
      `SELECT count(*)::int AS n, count(*) FILTER (WHERE n.severity = 'critical')::int AS critical
         FROM admin_notifications n
        WHERE n.kind = ANY($2::text[]) AND n.created_at > now() - interval '90 days'
          AND NOT EXISTS (SELECT 1 FROM admin_notification_reads r WHERE r.notification_id = n.id AND r.staff_id = $1)`,
      [req.user!.id, kinds]);
    res.json({ unread: r!.n, critical: r!.critical });
  } catch (e) { next(e); }
});

notificationsRouter.post('/:id/read', requirePermission('notifications.view'),
  validate({ params: z.object({ id: z.coerce.number().int().positive() }).strict() }), async (req, res, next) => {
    try {
      await query(`INSERT INTO admin_notification_reads (notification_id, staff_id)
                   SELECT id, $2 FROM admin_notifications WHERE id = $1 ON CONFLICT DO NOTHING`, [req.params.id, req.user!.id]);
      res.status(204).end();
    } catch (e) { next(e); }
  });

notificationsRouter.post('/read-all', requirePermission('notifications.view'), async (req, res, next) => {
  try {
    const kinds = await visibleKinds(req.user!.id, req.user!.role);
    await query(`INSERT INTO admin_notification_reads (notification_id, staff_id)
                 SELECT id, $1 FROM admin_notifications WHERE kind = ANY($2::text[]) ON CONFLICT DO NOTHING`, [req.user!.id, kinds]);
    res.status(204).end();
  } catch (e) { next(e); }
});

notificationsRouter.get('/preferences', requirePermission('notifications.view'), async (req, res, next) => {
  try {
    const { rows } = await query<{ kind: NotificationKind; in_app: boolean; email: boolean }>(
      'SELECT kind, in_app, email FROM admin_notification_prefs WHERE staff_id = $1', [req.user!.id]);
    const byKind = new Map(rows.map((r) => [r.kind, r]));
    const body: NotificationPrefs = {
      prefs: KINDS.map((k) => ({ kind: k, inApp: byKind.get(k)?.in_app ?? true, email: byKind.get(k)?.email ?? false })),
      emailConfigured: mailConfigured(),
    };
    res.json(body);
  } catch (e) { next(e); }
});

notificationsRouter.put('/preferences', requirePermission('notifications.view'), validate({ body: notificationPrefsInput }), async (req, res, next) => {
  try {
    const { prefs } = req.body as { prefs: { kind: NotificationKind; inApp: boolean; email: boolean }[] };
    for (const p of prefs) {
      await query(
        `INSERT INTO admin_notification_prefs (staff_id, kind, in_app, email) VALUES ($1, $2, $3, $4)
         ON CONFLICT (staff_id, kind) DO UPDATE SET in_app = EXCLUDED.in_app, email = EXCLUDED.email`,
        [req.user!.id, p.kind, p.inApp, p.email]);
    }
    res.status(204).end();
  } catch (e) { next(e); }
});
