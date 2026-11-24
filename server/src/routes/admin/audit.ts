import { Router } from 'express';
import { query } from '../../db/pool.js';
import { audit } from '../../lib/audit.js';
import { resolveRange } from '../../lib/range.js';
import { dayEnd, dayStart } from '../../lib/time.js';
import { likeEscape } from '../../lib/txnFilters.js';
import { requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { type Paged } from '../../../../shared/schemas.js';
import { auditLogQuery, rangeQuery, type AuditRow, type AuditVerifyResult } from '../../../../shared/admin.js';

/** Read-only view of the append-only, hash-chained audit log. */
export const auditRouter = Router();

auditRouter.get('/', requirePermission('audit.view'), validate({ query: auditLogQuery }), async (req, res, next) => {
  try {
    const f = req.query as unknown as { action?: string; result?: string; actor?: string; target?: string; from?: string; to?: string; page: number; pageSize: number };
    const params: unknown[] = [];
    const p = (v: unknown) => { params.push(v); return `$${params.length}`; };
    const where: string[] = [];
    if (f.action) where.push(`l.action LIKE ${p(`${likeEscape(f.action)}%`)}`);
    if (f.result) where.push(`l.result = ${p(f.result)}`);
    if (f.actor) where.push(`l.actor_email ILIKE ${p(`%${likeEscape(f.actor)}%`)}`);
    if (f.target) where.push(`l.target_id = ${p(f.target)}`);
    if (f.from) where.push(`l.created_at >= ${dayStart(p(f.from))}`);
    if (f.to) where.push(`l.created_at < ${dayEnd(p(f.to))}`);
    const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const { rows: [cnt] } = await query<{ n: number }>(`SELECT count(*)::int AS n FROM audit_logs l ${w}`, params);
    const { rows } = await query<AuditRow>(
      `SELECT l.id::int, l.actor_email AS "actorEmail", l.actor_role AS "actorRole", l.action, l.target_type AS "targetType",
              l.target_id AS "targetId", l.result, l.metadata, host(l.ip) AS ip, l.created_at AS "createdAt"
         FROM audit_logs l ${w} ORDER BY l.id DESC LIMIT ${p(f.pageSize)} OFFSET ${p((f.page - 1) * f.pageSize)}`, params);
    const body: Paged<AuditRow> = { items: rows, total: cnt!.n, page: f.page, pageSize: f.pageSize };
    res.json(body);
  } catch (e) { next(e); }
});

/** Recomputes every hash in order. Any edited, deleted or re-ordered row shows up as the first broken id. */
auditRouter.post('/verify', requirePermission('audit.verify'), async (req, res, next) => {
  try {
    const { rows: [r] } = await query<{ checked: number; broken: number | null }>(
      `WITH c AS (
         SELECT a.id, a.hash, a.prev_hash, lag(a.hash) OVER (ORDER BY a.id) AS lag_hash, audit_row_hash(a.prev_hash, a) AS recomputed
           FROM audit_logs a)
       SELECT (SELECT count(*)::int FROM c) AS checked,
              (SELECT min(id)::int FROM c WHERE recomputed IS DISTINCT FROM hash OR coalesce(lag_hash, 'GENESIS') IS DISTINCT FROM prev_hash) AS broken`);
    const body: AuditVerifyResult = { ok: r!.broken === null, checked: r!.checked, firstBrokenId: r!.broken, verifiedAt: new Date().toISOString() };
    await audit(req, 'audit.verify', {}, { ok: body.ok, checked: body.checked, firstBrokenId: body.firstBrokenId }, body.ok ? 'success' : 'failure');
    res.json(body);
  } catch (e) { next(e); }
});

/** Security overview: sign-in failures, lockouts, blocked access and live staff sessions. */
auditRouter.get('/security', requirePermission('security.view'), validate({ query: rangeQuery }), async (req, res, next) => {
  try {
    const { from, to } = resolveRange(req.query as { from?: string; to?: string }, 7);
    const [counts, topIps, sessions] = await Promise.all([
      query<{ failed: number; succeeded: number; denied: number; locked: number; resets: number }>(
        `SELECT count(*) FILTER (WHERE action = 'auth.login_failed')::int AS failed,
                count(*) FILTER (WHERE action = 'auth.login')::int AS succeeded,
                count(*) FILTER (WHERE result = 'denied')::int AS denied,
                count(*) FILTER (WHERE action = 'auth.login_failed' AND (metadata->>'lockedNow')::boolean)::int AS locked,
                count(*) FILTER (WHERE action = 'auth.password_reset_requested')::int AS resets
           FROM audit_logs WHERE created_at >= ${dayStart('$1')} AND created_at < ${dayEnd('$2')}`, [from, to]),
      query<{ ip: string; failures: number; accounts: number }>(
        `SELECT host(ip) AS ip, count(*)::int AS failures, count(DISTINCT target_id)::int AS accounts
           FROM audit_logs WHERE action = 'auth.login_failed' AND ip IS NOT NULL
            AND created_at >= ${dayStart('$1')} AND created_at < ${dayEnd('$2')}
          GROUP BY 1 ORDER BY 2 DESC LIMIT 10`, [from, to]),
      query<{ id: string; email: string; role: string; ip: string | null; userAgent: string; createdAt: string; lastSeenAt: string }>(
        `SELECT s.id, u.email, u.role, host(s.ip) AS ip, s.user_agent AS "userAgent", s.created_at AS "createdAt", s.last_seen_at AS "lastSeenAt"
           FROM sessions s JOIN users u ON u.id = s.user_id
          WHERE s.kind = 'staff' AND s.revoked_at IS NULL AND s.expires_at > now() ORDER BY s.last_seen_at DESC LIMIT 50`),
    ]);
    res.json({ range: { from, to }, counts: counts.rows[0], topFailingIps: topIps.rows, staffSessions: sessions.rows });
  } catch (e) { next(e); }
});
