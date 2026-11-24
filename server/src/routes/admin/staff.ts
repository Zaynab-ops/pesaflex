import { Router } from 'express';
import { query } from '../../db/pool.js';
import { createResetLink } from '../../lib/accounts.js';
import { audit } from '../../lib/audit.js';
import { newToken } from '../../lib/crypto.js';
import { badRequest, HttpError, notFound } from '../../lib/http.js';
import { mailConfigured, sendMail } from '../../lib/mailer.js';
import { notify } from '../../lib/notify.js';
import { hashPassword } from '../../lib/passwords.js';
import { revokeUserSessions } from '../../lib/sessions.js';
import { requirePermission } from '../../middleware/auth.js';
import { adminWriteLimiter } from '../../middleware/security.js';
import { validate } from '../../middleware/validate.js';
import { STAFF_ROLE_LABELS, type StaffRole } from '../../../../shared/permissions.js';
import { idParam } from '../../../../shared/schemas.js';
import {
  createStaffInput, reasonInput, staffRoleInput, userStatusChange,
  type CreateStaffResponse, type StaffMemberRow,
} from '../../../../shared/admin.js';

/**
 * Staff accounts (super administrators only). New staff never get a password from anyone:
 * they receive a single-use invite link and choose their own.
 */
export const staffRouter = Router();
staffRouter.use(requirePermission('staff.manage'));

const STAFF_COLS = `u.id, u.full_name AS "fullName", u.email, u.role, u.status, u.last_login_at AS "lastLoginAt",
  u.created_at AS "createdAt", cb.email AS "createdBy",
  (SELECT count(*)::int FROM sessions s WHERE s.user_id = u.id AND s.kind = 'staff' AND s.revoked_at IS NULL AND s.expires_at > now()) AS "activeSessions",
  (u.password_changed_at IS NULL) AS "pendingInvite"`;
const STAFF_FROM = `users u LEFT JOIN users cb ON cb.id = u.created_by`;
const isStaff = `u.role IN ('super_admin', 'admin', 'support')`;

async function member(id: string) {
  const { rows: [m] } = await query<StaffMemberRow>(`SELECT ${STAFF_COLS} FROM ${STAFF_FROM} WHERE u.id = $1 AND ${isStaff}`, [id]);
  return m ?? null;
}

/** Refuse changes that would leave nobody able to manage staff. */
async function assertNotLastSuperAdmin(id: string) {
  const { rows: [r] } = await query<{ n: number; is_super: boolean }>(
    `SELECT (SELECT count(*)::int FROM users WHERE role = 'super_admin' AND status = 'active') AS n,
            EXISTS (SELECT 1 FROM users WHERE id = $1 AND role = 'super_admin' AND status = 'active') AS is_super`, [id]);
  if (r!.is_super && r!.n <= 1) throw new HttpError(409, 'last_super_admin', 'There must always be at least one active super administrator');
}

staffRouter.get('/', async (_req, res, next) => {
  try {
    const { rows } = await query<StaffMemberRow>(
      `SELECT ${STAFF_COLS} FROM ${STAFF_FROM} WHERE ${isStaff}
        ORDER BY array_position(ARRAY['super_admin','admin','support']::user_role[], u.role), u.full_name`);
    res.json({ items: rows });
  } catch (e) { next(e); }
});

staffRouter.post('/', adminWriteLimiter, validate({ body: createStaffInput }), async (req, res, next) => {
  try {
    const { fullName, email, role } = req.body as { fullName: string; email: string; role: StaffRole };
    // unusable random password until the invite is accepted; password_changed_at stays NULL ("pending invite")
    const placeholder = await hashPassword(newToken());
    const { rows: [u] } = await query<{ id: string }>(
      `INSERT INTO users (email, password_hash, full_name, role, created_by) VALUES ($1, $2, $3, $4::user_role, $5)
       ON CONFLICT (email) DO NOTHING RETURNING id`, [email, placeholder, fullName, role, req.user!.id]);
    if (!u) throw new HttpError(409, 'email_taken', 'That email already has a PesaFlex account');
    const link = await createResetLink(u.id, 'invite', 'staff', req.ip ?? null);
    const result = await sendMail({
      to: email,
      subject: 'You have been invited to the PesaFlex admin portal',
      text: `Hi ${fullName.split(' ')[0]},\n\n${req.user!.fullName} added you as a ${STAFF_ROLE_LABELS[role]}.\nChoose your password within 72 hours:\n${link}\n\nThis link works once.`,
    });
    const emailed = result === 'sent';
    await audit(req, 'staff.create', { type: 'user', id: u.id }, { email, role, emailed });
    await notify({ kind: 'admin_event', severity: 'warning', title: 'New staff account created', body: `${email} as ${STAFF_ROLE_LABELS[role]} by ${req.user!.email}`, target: { type: 'user', id: u.id } });
    const body: CreateStaffResponse = { member: (await member(u.id))!, inviteLink: mailConfigured() ? null : link, emailed };
    res.status(201).json(body);
  } catch (e) { next(e); }
});

staffRouter.post('/:id/invite', adminWriteLimiter, validate({ params: idParam }), async (req, res, next) => {
  try {
    const m = await member(req.params.id!);
    if (!m) throw notFound('Staff member');
    if (!m.pendingInvite) throw badRequest('This person has already set a password. They can use "Forgot password" instead.');
    const link = await createResetLink(m.id, 'invite', 'staff', req.ip ?? null);
    const result = await sendMail({ to: m.email, subject: 'Your PesaFlex admin invite', text: `Choose your password within 72 hours:\n${link}` });
    await audit(req, 'staff.invite_resend', { type: 'user', id: m.id }, { emailed: result === 'sent' });
    res.json({ inviteLink: mailConfigured() ? null : link, emailed: result === 'sent' });
  } catch (e) { next(e); }
});

staffRouter.patch('/:id/role', adminWriteLimiter, validate({ params: idParam, body: staffRoleInput }), async (req, res, next) => {
  try {
    const { role, reason } = req.body as { role: StaffRole; reason: string };
    if (req.params.id === req.user!.id) throw badRequest('You cannot change your own role. Ask another super administrator.');
    const m = await member(req.params.id!);
    if (!m) throw notFound('Staff member');
    if (m.role === role) throw badRequest(`This person is already a ${STAFF_ROLE_LABELS[role]}`);
    if (role !== 'super_admin') await assertNotLastSuperAdmin(m.id);
    await query(`UPDATE users SET role = $2::user_role WHERE id = $1`, [m.id, role]);
    const ended = await revokeUserSessions(m.id, 'role_changed');
    await audit(req, 'staff.role_change', { type: 'user', id: m.id }, { from: m.role, to: role, reason, sessionsEnded: ended });
    await notify({ kind: 'admin_event', severity: 'warning', title: 'Staff role changed', body: `${m.email}: ${STAFF_ROLE_LABELS[m.role]} → ${STAFF_ROLE_LABELS[role]} by ${req.user!.email}`, target: { type: 'user', id: m.id } });
    res.json({ member: await member(m.id) });
  } catch (e) { next(e); }
});

/** Deactivate (remove access) or reactivate a staff account. Records are kept for the audit trail. */
staffRouter.patch('/:id/status', adminWriteLimiter, validate({ params: idParam, body: userStatusChange }), async (req, res, next) => {
  try {
    const { status, reason } = req.body as { status: 'active' | 'suspended'; reason: string };
    if (req.params.id === req.user!.id) throw badRequest('You cannot deactivate your own account');
    const m = await member(req.params.id!);
    if (!m) throw notFound('Staff member');
    if (status === 'suspended') await assertNotLastSuperAdmin(m.id);
    await query(`UPDATE users SET status = $2::user_status WHERE id = $1`, [m.id, status]);
    const ended = status === 'suspended' ? await revokeUserSessions(m.id, 'staff_deactivated') : 0;
    await audit(req, status === 'suspended' ? 'staff.deactivate' : 'staff.reactivate', { type: 'user', id: m.id }, { reason, sessionsEnded: ended });
    await notify({ kind: 'admin_event', severity: 'warning', title: status === 'suspended' ? 'Staff access removed' : 'Staff access restored', body: `${m.email} by ${req.user!.email}: ${reason}`, target: { type: 'user', id: m.id } });
    res.json({ member: await member(m.id) });
  } catch (e) { next(e); }
});

staffRouter.post('/:id/sessions/revoke', adminWriteLimiter, validate({ params: idParam, body: reasonInput }), async (req, res, next) => {
  try {
    const m = await member(req.params.id!);
    if (!m) throw notFound('Staff member');
    const ended = await revokeUserSessions(m.id, 'revoked_by_super_admin', m.id === req.user!.id ? req.user!.sessionId : undefined);
    await audit(req, 'staff.sessions_revoke', { type: 'user', id: m.id }, { reason: (req.body as { reason: string }).reason, sessionsEnded: ended });
    res.json({ sessionsEnded: ended });
  } catch (e) { next(e); }
});
