import { Router } from 'express';
import { query } from '../../db/pool.js';
import { audit } from '../../lib/audit.js';
import { badRequest, notFound } from '../../lib/http.js';
import { notify } from '../../lib/notify.js';
import { revokeUserSessions } from '../../lib/sessions.js';
import { dayEnd, dayStart } from '../../lib/time.js';
import { likeEscape, maskPhone, TXN_COLS, TXN_FROM } from '../../lib/txnFilters.js';
import { requirePermission } from '../../middleware/auth.js';
import { adminWriteLimiter } from '../../middleware/security.js';
import { validate } from '../../middleware/validate.js';
import { can } from '../../../../shared/permissions.js';
import { idParam, type Paged } from '../../../../shared/schemas.js';
import {
  reasonInput, staffUserQuery, transactionQuery, userStatusChange,
  type ActivityEntry, type StaffTransactionRow, type StaffUserProfile, type StaffUserRow,
} from '../../../../shared/admin.js';

/**
 * Student accounts. Responses carry account metadata only: no password hashes, no reset
 * tokens, and phone numbers masked unless the staff member has users.contact.
 */
export const usersRouter = Router();

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const USER_COLS = `u.id, u.full_name AS "fullName", u.email, u.phone, u.university, u.status,
  u.flagged_at AS "flaggedAt", u.flag_reason AS "flagReason",
  (SELECT max(s.last_seen_at) FROM sessions s WHERE s.user_id = u.id) AS "lastActiveAt",
  u.created_at AS "createdAt"`;

usersRouter.get('/', requirePermission('users.view'), validate({ query: staffUserQuery }), async (req, res, next) => {
  try {
    const f = req.query as unknown as {
      q?: string; status?: string; flagged?: 'true' | 'false'; from?: string; to?: string;
      sort: 'newest' | 'oldest' | 'name' | 'last_active'; page: number; pageSize: number;
    };
    const params: unknown[] = [];
    const p = (v: unknown) => { params.push(v); return `$${params.length}`; };
    const where = [`u.role = 'student'`];
    if (f.q) {
      const q = f.q.trim();
      if (UUID_RE.test(q)) where.push(`u.id = ${p(q)}::uuid`);
      else {
        const like = p(`%${likeEscape(q)}%`);
        const digits = q.replace(/\D/g, '');
        // phone search matches on the last 9 digits so 0712…, 712… and +254712… all work
        const phone = digits.length >= 6 ? ` OR u.phone LIKE ${p(`%${digits.slice(-9)}%`)}` : '';
        where.push(`(u.full_name ILIKE ${like} OR u.email ILIKE ${like}${phone})`);
      }
    }
    if (f.status) where.push(`u.status = ${p(f.status)}::user_status`);
    if (f.flagged === 'true') where.push('u.flagged_at IS NOT NULL');
    if (f.flagged === 'false') where.push('u.flagged_at IS NULL');
    if (f.from) where.push(`u.created_at >= ${dayStart(p(f.from))}`);
    if (f.to) where.push(`u.created_at < ${dayEnd(p(f.to))}`);
    const w = where.join(' AND ');
    const order = { newest: 'u.created_at DESC', oldest: 'u.created_at ASC', name: 'u.full_name ASC', last_active: '"lastActiveAt" DESC NULLS LAST' }[f.sort];
    const { rows: [cnt] } = await query<{ n: number }>(`SELECT count(*)::int AS n FROM users u WHERE ${w}`, params);
    const { rows } = await query<StaffUserRow>(
      `SELECT ${USER_COLS} FROM users u WHERE ${w} ORDER BY ${order}, u.id LIMIT ${p(f.pageSize)} OFFSET ${p((f.page - 1) * f.pageSize)}`, params);
    const full = can(req.user!.role, 'users.contact');
    const body: Paged<StaffUserRow> = { items: rows.map((r) => ({ ...r, phone: maskPhone(r.phone, full) })), total: cnt!.n, page: f.page, pageSize: f.pageSize };
    res.json(body);
  } catch (e) { next(e); }
});

async function loadProfile(id: string, fullPhone: boolean): Promise<StaffUserProfile | null> {
  const { rows: [u] } = await query<StaffUserProfile & { phone: string | null }>(
    `SELECT ${USER_COLS}, u.last_login_at AS "lastLoginAt", u.locked_until AS "lockedUntil", u.failed_logins AS "failedLogins",
            fb.email AS "flaggedBy",
            (SELECT count(*)::int FROM sessions s WHERE s.user_id = u.id AND s.revoked_at IS NULL AND s.expires_at > now()) AS "activeSessions",
            json_build_object(
              'transactions', (SELECT count(*)::int FROM transactions t WHERE t.user_id = u.id),
              'reversed', (SELECT count(*)::int FROM transactions t WHERE t.user_id = u.id AND t.status = 'reversed'),
              'lastTransactionAt', (SELECT max(t.occurred_at) FROM transactions t WHERE t.user_id = u.id),
              'openTickets', (SELECT count(*)::int FROM support_tickets k WHERE k.user_id = u.id AND k.status NOT IN ('resolved', 'closed')),
              'daysActive30d', (SELECT count(*)::int FROM user_activity_days a WHERE a.user_id = u.id AND a.day > current_date - 30)
            ) AS stats
       FROM users u LEFT JOIN users fb ON fb.id = u.flagged_by
      WHERE u.id = $1 AND u.role = 'student'`, [id]);
  return u ? { ...u, phone: maskPhone(u.phone, fullPhone) } : null;
}

usersRouter.get('/:id', requirePermission('users.view'), validate({ params: idParam }), async (req, res, next) => {
  try {
    const u = await loadProfile(req.params.id!, can(req.user!.role, 'users.contact'));
    if (!u) throw notFound('Student');
    // opening a profile is itself recorded, so access to personal data is accountable
    await audit(req, 'user.view', { type: 'user', id: u.id });
    res.json({ user: u });
  } catch (e) { next(e); }
});

/** A student's transactions, for staff allowed to review them. */
usersRouter.get('/:id/transactions', requirePermission('users.view', 'transactions.view'),
  validate({ params: idParam, query: transactionQuery }), async (req, res, next) => {
    try {
      const f = req.query as unknown as { page: number; pageSize: number };
      const { rows: [cnt] } = await query<{ n: number }>('SELECT count(*)::int AS n FROM transactions WHERE user_id = $1', [req.params.id]);
      const { rows } = await query<StaffTransactionRow>(
        `SELECT ${TXN_COLS} FROM ${TXN_FROM} WHERE t.user_id = $1 ORDER BY t.occurred_at DESC LIMIT $2 OFFSET $3`,
        [req.params.id, f.pageSize, (f.page - 1) * f.pageSize]);
      const body: Paged<StaffTransactionRow> = { items: rows, total: cnt!.n, page: f.page, pageSize: f.pageSize };
      res.json(body);
    } catch (e) { next(e); }
  });

/** Sign-ins, failed attempts, resets and every staff action taken on this account. */
usersRouter.get('/:id/activity', requirePermission('users.view'), validate({ params: idParam }), async (req, res, next) => {
  try {
    const { rows } = await query<ActivityEntry>(
      `SELECT id::int, action, result, actor_email AS "actorEmail", metadata, host(ip) AS ip, created_at AS "createdAt"
         FROM audit_logs
        WHERE (target_type = 'user' AND target_id = $1) OR actor_id = $1::uuid
        ORDER BY id DESC LIMIT 100`, [req.params.id]);
    res.json({ items: rows });
  } catch (e) { next(e); }
});

usersRouter.patch('/:id/status', requirePermission('users.manage'), adminWriteLimiter,
  validate({ params: idParam, body: userStatusChange }), async (req, res, next) => {
    try {
      const { status, reason } = req.body as { status: 'active' | 'suspended'; reason: string };
      const { rows: [u] } = await query<{ id: string; email: string; previous: string }>(
        `UPDATE users u SET status = $2::user_status,
                failed_logins = CASE WHEN $2::user_status = 'active' THEN 0 ELSE failed_logins END,
                locked_until = CASE WHEN $2::user_status = 'active' THEN NULL ELSE locked_until END
           FROM (SELECT status AS previous FROM users WHERE id = $1) prev
          WHERE u.id = $1 AND u.role = 'student'
          RETURNING u.id, u.email, prev.previous`, [req.params.id, status]);
      if (!u) throw notFound('Student');
      const ended = status === 'suspended' ? await revokeUserSessions(u.id, 'suspended') : 0;
      await audit(req, status === 'suspended' ? 'user.suspend' : 'user.reactivate', { type: 'user', id: u.id },
        { reason, previous: u.previous, sessionsEnded: ended });
      res.json({ id: u.id, status });
    } catch (e) { next(e); }
  });

usersRouter.post('/:id/flag', requirePermission('users.manage'), adminWriteLimiter,
  validate({ params: idParam, body: reasonInput }), async (req, res, next) => {
    try {
      const { reason } = req.body as { reason: string };
      const { rows: [u] } = await query<{ id: string; email: string }>(
        `UPDATE users SET flagged_at = now(), flag_reason = $2, flagged_by = $3 WHERE id = $1 AND role = 'student' RETURNING id, email`,
        [req.params.id, reason, req.user!.id]);
      if (!u) throw notFound('Student');
      await audit(req, 'user.flag', { type: 'user', id: u.id }, { reason });
      await notify({ kind: 'suspicious_activity', severity: 'warning', title: 'Account flagged for investigation', body: `${u.email} · ${reason}`, target: { type: 'user', id: u.id } });
      res.json({ id: u.id, flagged: true });
    } catch (e) { next(e); }
  });

usersRouter.post('/:id/unflag', requirePermission('users.manage'), adminWriteLimiter,
  validate({ params: idParam, body: reasonInput }), async (req, res, next) => {
    try {
      const { rows: [u] } = await query<{ id: string }>(
        `UPDATE users SET flagged_at = NULL, flag_reason = NULL, flagged_by = NULL WHERE id = $1 AND role = 'student' AND flagged_at IS NOT NULL RETURNING id`,
        [req.params.id]);
      if (!u) throw badRequest('This account is not flagged');
      await audit(req, 'user.unflag', { type: 'user', id: u.id }, { reason: (req.body as { reason: string }).reason });
      res.json({ id: u.id, flagged: false });
    } catch (e) { next(e); }
  });

usersRouter.post('/:id/sessions/revoke', requirePermission('users.manage'), adminWriteLimiter,
  validate({ params: idParam, body: reasonInput }), async (req, res, next) => {
    try {
      const { rows: [u] } = await query<{ id: string }>(`SELECT id FROM users WHERE id = $1 AND role = 'student'`, [req.params.id]);
      if (!u) throw notFound('Student');
      const ended = await revokeUserSessions(u.id, 'revoked_by_staff');
      await audit(req, 'user.sessions_revoke', { type: 'user', id: u.id }, { reason: (req.body as { reason: string }).reason, sessionsEnded: ended });
      res.json({ sessionsEnded: ended });
    } catch (e) { next(e); }
  });

