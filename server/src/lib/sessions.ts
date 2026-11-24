import type { CookieOptions, Request, Response } from 'express';
import { env } from '../config/env.js';
import { query } from '../db/pool.js';
import { newToken, sha256 } from './crypto.js';
import { getSettings } from './settings.js';
import { nairobiDate } from './time.js';
import type { Role } from '../../../shared/permissions.js';

export type SessionKind = 'student' | 'staff';

/**
 * Two separate cookies. The staff cookie is scoped to /api/admin, so it is never sent with
 * student requests, and it has no Max-Age, so closing the browser ends the admin session.
 */
export const COOKIE: Record<SessionKind, { name: string; path: string }> = {
  student: { name: env.isProd ? '__Host-pesaflex_sid' : 'pesaflex_sid', path: '/' },
  staff: { name: env.isProd ? '__Secure-pesaflex_staff' : 'pesaflex_staff', path: '/api/admin' },
};

function cookieOptions(kind: SessionKind): CookieOptions {
  return {
    httpOnly: true, // JavaScript cannot read it, so XSS cannot steal it
    secure: env.isProd, // HTTPS only in production
    sameSite: 'strict', // never sent on cross-site requests
    path: COOKIE[kind].path,
    ...(kind === 'student' ? { maxAge: env.STUDENT_SESSION_DAYS * 86_400_000 } : {}),
  };
}

export async function startSession(req: Request, res: Response, userId: string, kind: SessionKind) {
  const token = newToken();
  const lifetime = kind === 'student' ? `${env.STUDENT_SESSION_DAYS} days` : `${env.STAFF_SESSION_HOURS} hours`;
  const { rows: [s] } = await query<{ id: string }>(
    `INSERT INTO sessions (user_id, token_hash, kind, ip, user_agent, expires_at)
     VALUES ($1, $2, $3, $4, $5, now() + $6::interval) RETURNING id`,
    [userId, sha256(token), kind, req.ip ?? null, (req.get('user-agent') ?? '').slice(0, 300), lifetime]);
  res.cookie(COOKIE[kind].name, token, cookieOptions(kind));
  await markActive(userId);
  return s!.id;
}

export function clearCookie(res: Response, kind: SessionKind) {
  const { maxAge: _m, ...opts } = cookieOptions(kind);
  res.clearCookie(COOKIE[kind].name, opts);
}

export interface SessionUser {
  id: string; role: Role; fullName: string; email: string; sessionId: string;
}
export type SessionResult = { ok: true; user: SessionUser } | { ok: false; reason: 'none' | 'expired' };

/**
 * Looks up the session from the cookie and re-reads the user, so suspension, role changes and
 * revocation take effect on the very next request. Enforces the absolute and idle limits.
 */
export async function readSession(req: Request, kind: SessionKind): Promise<SessionResult> {
  const token = req.cookies?.[COOKIE[kind].name];
  if (typeof token !== 'string' || token.length < 20 || token.length > 100) return { ok: false, reason: 'none' };
  const s = await getSettings();
  const idle = kind === 'student' ? s.accounts.studentIdleMinutes : s.accounts.staffIdleMinutes;
  const { rows: [r] } = await query<{
    session_id: string; last_seen_at: Date; user_id: string; role: Role; full_name: string; email: string;
    status: string; fresh: boolean;
  }>(
    `SELECT s.id AS session_id, s.last_seen_at, u.id AS user_id, u.role, u.full_name, u.email, u.status,
            s.last_seen_at > now() - interval '1 minute' AS fresh
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.kind = $2 AND s.revoked_at IS NULL
        AND s.expires_at > now() AND s.last_seen_at > now() - make_interval(mins => $3::int)`,
    [sha256(token), kind, idle]);
  if (!r || r.status !== 'active') return { ok: false, reason: 'expired' };
  if (!r.fresh) {
    // sliding idle window, written at most once a minute per session
    await query('UPDATE sessions SET last_seen_at = now() WHERE id = $1', [r.session_id]);
    await markActive(r.user_id);
  }
  return { ok: true, user: { id: r.user_id, role: r.role, fullName: r.full_name, email: r.email, sessionId: r.session_id } };
}

export async function revokeSession(sessionId: string, reason: string) {
  await query('UPDATE sessions SET revoked_at = now(), revoked_reason = $2 WHERE id = $1 AND revoked_at IS NULL', [sessionId, reason]);
}
/** Ends every live session of a user (suspension, password change, role change). Returns how many. */
export async function revokeUserSessions(userId: string, reason: string, exceptSessionId?: string) {
  const { rowCount } = await query(
    `UPDATE sessions SET revoked_at = now(), revoked_reason = $2
      WHERE user_id = $1 AND revoked_at IS NULL AND ($3::uuid IS NULL OR id <> $3::uuid)`,
    [userId, reason, exceptSessionId ?? null]);
  return rowCount ?? 0;
}

async function markActive(userId: string) {
  await query('INSERT INTO user_activity_days (user_id, day) VALUES ($1, $2) ON CONFLICT DO NOTHING', [userId, nairobiDate()]);
}
