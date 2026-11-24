import type { Request, Response } from 'express';
import { env } from '../config/env.js';
import { pool, query } from '../db/pool.js';
import { audit } from './audit.js';
import { newToken, sha256 } from './crypto.js';
import { HttpError } from './http.js';
import { sendMail } from './mailer.js';
import { notify } from './notify.js';
import { hashPassword, passwordProblem, verifyPassword } from './passwords.js';
import { revokeUserSessions, startSession, type SessionKind } from './sessions.js';
import { getSettings } from './settings.js';
import { isStaffRole, type Role } from '../../../shared/permissions.js';

// compared against when the e-mail is unknown, so response time does not reveal which accounts exist
const DUMMY_HASH = hashPassword(newToken());
const INVALID = () => new HttpError(401, 'invalid_credentials', 'Email or password is incorrect, or the account is locked. Try again or reset your password.');

interface LoginRow {
  id: string; email: string; password_hash: string; role: Role; status: string; full_name: string;
  locked_until: Date | null; failed_logins: number;
}

/**
 * Password sign-in for one area. Student accounts can only sign in to the student app and
 * staff accounts only through the admin sign-in; anything else gets the same generic error.
 */
export async function login(req: Request, res: Response, area: SessionKind, email: string, password: string) {
  const s = await getSettings();
  const { rows: [u] } = await query<LoginRow>(
    `SELECT id, email, password_hash, role, status, full_name, locked_until, failed_logins FROM users WHERE email = $1`, [email]);
  const ok = await verifyPassword(u?.password_hash ?? (await DUMMY_HASH), password);
  const rightArea = !!u && (area === 'staff' ? isStaffRole(u.role) : u.role === 'student');
  const locked = !!u?.locked_until && u.locked_until > new Date();

  if (!u || !ok || !rightArea || locked || u.status !== 'active') {
    let lockedNow = false;
    if (u && rightArea && !ok && !locked) {
      const fails = u.failed_logins + 1;
      lockedNow = fails >= s.accounts.maxFailedLogins;
      await query(
        `UPDATE users SET failed_logins = $2::int,
           locked_until = CASE WHEN $3::boolean THEN now() + make_interval(mins => $4::int) ELSE locked_until END,
           flagged_at = CASE WHEN $3::boolean AND flagged_at IS NULL THEN now() ELSE flagged_at END,
           flag_reason = CASE WHEN $3::boolean AND flag_reason IS NULL THEN 'Locked after repeated failed sign-ins' ELSE flag_reason END
         WHERE id = $1`, [u.id, fails, lockedNow, s.accounts.lockoutMinutes]);
      if (lockedNow || (area === 'staff' && fails >= 3)) {
        await notify({
          kind: 'suspicious_activity', severity: area === 'staff' ? 'critical' : 'warning',
          title: lockedNow ? `${area === 'staff' ? 'Staff' : 'Student'} account locked after ${fails} failed sign-ins` : `Repeated failed sign-ins on a staff account`,
          body: `${u.email} · last attempt from ${req.ip ?? 'unknown IP'}`,
          target: { type: 'user', id: u.id },
          throttle: { key: `login:${u.id}:${lockedNow}`, minutes: 30 },
        });
      }
    }
    const reason = !u ? 'unknown_email' : !rightArea ? 'wrong_area' : locked ? 'locked' : u.status !== 'active' ? 'suspended' : 'bad_password';
    await audit(req, 'auth.login_failed', { type: 'user', id: u?.id ?? null }, { area, reason, lockedNow }, 'failure');
    throw INVALID();
  }

  await query('UPDATE users SET failed_logins = 0, locked_until = NULL, last_login_at = now() WHERE id = $1', [u.id]);
  const sessionId = await startSession(req, res, u.id, area);
  req.user = { id: u.id, role: u.role, fullName: u.full_name, email: u.email, sessionId };
  await audit(req, 'auth.login', { type: 'user', id: u.id }, { area });
  return req.user;
}

export async function register(
  req: Request, res: Response,
  input: { fullName: string; email: string; phone?: string; university?: string; password: string; consent: true; alertChannels?: string[] },
) {
  const s = await getSettings();
  if (!s.accounts.registrationOpen) throw new HttpError(403, 'registration_closed', 'New sign-ups are paused. Please try again later.');
  const problem = passwordProblem(input.password, { minLength: s.accounts.passwordMinLength, email: input.email, name: input.fullName });
  if (problem) throw new HttpError(400, 'weak_password', problem, [{ path: 'password', message: problem }]);
  const hash = await hashPassword(input.password);
  const { rows: [u] } = await query<{ id: string }>(
    `INSERT INTO users (email, password_hash, full_name, phone, university, role, password_changed_at, consent_at, alert_channels)
     VALUES ($1, $2, $3, $4, $5, 'student', now(), now(), $6)
     ON CONFLICT (email) DO NOTHING RETURNING id`,
    [input.email, hash, input.fullName, input.phone ?? null, input.university ?? null,
     [...new Set(['in_app', ...(input.alertChannels ?? [])])].filter((c) => c !== 'sms' || input.phone)]);
  if (!u) throw new HttpError(409, 'email_taken', 'An account with this email already exists. Sign in or reset your password.');
  const sessionId = await startSession(req, res, u.id, 'student');
  req.user = { id: u.id, role: 'student', fullName: input.fullName, email: input.email, sessionId };
  await audit(req, 'auth.register', { type: 'user', id: u.id });
  await notify({ kind: 'new_user', title: 'New student registered', body: `${input.fullName}${input.university ? ` · ${input.university}` : ''}`, target: { type: 'user', id: u.id } });
  return req.user;
}

/** Creates a single-use link (30 min for resets, 72 h for staff invites). Older unused links for the user stop working. */
export async function createResetLink(userId: string, purpose: 'reset' | 'invite', area: SessionKind, ip: string | null) {
  const token = newToken();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`UPDATE password_resets SET used_at = now() WHERE user_id = $1 AND used_at IS NULL`, [userId]);
    await client.query(
      `INSERT INTO password_resets (user_id, token_hash, purpose, expires_at, requested_ip)
       VALUES ($1, $2, $3, now() + $4::interval, $5)`,
      [userId, sha256(token), purpose, purpose === 'invite' ? '72 hours' : '30 minutes', ip]);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { client.release(); }
  // the token is in the URL fragment, so it is never sent to a server in a request line or Referer header
  return `${env.APP_URL}${area === 'staff' ? '/admin' : ''}/reset-password#token=${token}`;
}

/** Always answers the same way, whether or not the e-mail belongs to an account. */
export async function requestReset(req: Request, email: string, area: SessionKind) {
  const { rows: [u] } = await query<{ id: string; role: Role; status: string; full_name: string }>(
    'SELECT id, role, status, full_name FROM users WHERE email = $1', [email]);
  const eligible = !!u && u.status === 'active' && (area === 'staff' ? isStaffRole(u.role) : u.role === 'student');
  if (eligible) {
    const link = await createResetLink(u.id, 'reset', area, req.ip ?? null);
    await sendMail({
      to: email,
      subject: 'Reset your PesaFlex password',
      text: `Hi ${u.full_name.split(' ')[0]},\n\nUse this link within 30 minutes to choose a new password:\n${link}\n\nIf you did not ask for this, ignore this email. Your password stays the same.`,
    });
  }
  await audit(req, 'auth.password_reset_requested', { type: 'user', id: u?.id ?? null }, { area, sent: eligible }, eligible ? 'success' : 'failure');
}

/** Sets a new password from a reset or invite link, then signs the account out everywhere. */
export async function resetPassword(req: Request, token: string, password: string, area: SessionKind) {
  const s = await getSettings();
  const { rows: [r] } = await query<{ reset_id: string; user_id: string; email: string; full_name: string; role: Role; purpose: string }>(
    `SELECT p.id AS reset_id, u.id AS user_id, u.email, u.full_name, u.role, p.purpose
       FROM password_resets p JOIN users u ON u.id = p.user_id
      WHERE p.token_hash = $1 AND p.used_at IS NULL AND p.expires_at > now() AND u.status = 'active'`, [sha256(token)]);
  if (!r || (area === 'staff' ? !isStaffRole(r.role) : r.role !== 'student')) {
    await audit(req, 'auth.password_reset', {}, { area, reason: 'invalid_or_expired_link' }, 'failure');
    throw new HttpError(400, 'invalid_link', 'This link has expired or was already used. Ask for a new one.');
  }
  const minLength = isStaffRole(r.role) ? Math.max(12, s.accounts.passwordMinLength) : s.accounts.passwordMinLength;
  const problem = passwordProblem(password, { minLength, email: r.email, name: r.full_name });
  if (problem) throw new HttpError(400, 'weak_password', problem, [{ path: 'password', message: problem }]);
  const hash = await hashPassword(password);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const used = await client.query('UPDATE password_resets SET used_at = now() WHERE id = $1 AND used_at IS NULL', [r.reset_id]);
    if (!used.rowCount) throw new HttpError(400, 'invalid_link', 'This link was already used. Ask for a new one.');
    await client.query(
      `UPDATE users SET password_hash = $2, password_changed_at = now(), failed_logins = 0, locked_until = NULL WHERE id = $1`,
      [r.user_id, hash]);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { client.release(); }
  const ended = await revokeUserSessions(r.user_id, 'password_changed');
  req.user = undefined;
  await audit(req, r.purpose === 'invite' ? 'auth.invite_accepted' : 'auth.password_reset', { type: 'user', id: r.user_id }, { area, sessionsEnded: ended });
}
