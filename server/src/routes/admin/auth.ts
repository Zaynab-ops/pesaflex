import { Router } from 'express';
import { login, requestReset, resetPassword } from '../../lib/accounts.js';
import { audit } from '../../lib/audit.js';
import { clearCookie, readSession, revokeSession } from '../../lib/sessions.js';
import { getSettings } from '../../lib/settings.js';
import { adminLoginIpLimiter, adminLoginLimiter, forgotLimiter, resetLimiter } from '../../middleware/security.js';
import { validate } from '../../middleware/validate.js';
import { forgotPasswordInput, loginInput, resetPasswordInput } from '../../../../shared/schemas.js';
import { ROLE_PERMISSIONS, isStaffRole, type StaffRole } from '../../../../shared/permissions.js';
import type { StaffMe } from '../../../../shared/admin.js';

/**
 * Staff sign-in. These endpoints are the only admin URLs that answer without a staff session.
 * Student accounts are refused with the same generic message as a wrong password.
 */
export const adminAuthRouter = Router();

async function me(user: { id: string; fullName: string; email: string; role: string }): Promise<StaffMe> {
  const role = user.role as StaffRole;
  return {
    id: user.id, fullName: user.fullName, email: user.email, role,
    permissions: [...ROLE_PERMISSIONS[role]],
    idleMinutes: (await getSettings()).accounts.staffIdleMinutes,
  };
}

adminAuthRouter.post('/login', adminLoginIpLimiter, adminLoginLimiter, validate({ body: loginInput }), async (req, res, next) => {
  try {
    const { email, password } = req.body as { email: string; password: string };
    const u = await login(req, res, 'staff', email, password);
    res.json({ user: await me(u) });
  } catch (e) { next(e); }
});

adminAuthRouter.post('/logout', async (req, res, next) => {
  try {
    const s = await readSession(req, 'staff');
    if (s.ok) {
      req.user = s.user;
      await revokeSession(s.user.sessionId, 'logout');
      await audit(req, 'auth.logout', { type: 'user', id: s.user.id }, { area: 'staff' });
    }
    clearCookie(res, 'staff');
    res.status(204).end();
  } catch (e) { next(e); }
});

/** Like /me, but answers 200 with { user: null } when nobody is signed in, so the sign-in page loads without an error. */
adminAuthRouter.get('/session', async (req, res, next) => {
  try {
    const s = await readSession(req, 'staff');
    const ok = s.ok && isStaffRole(s.user.role);
    res.set('Cache-Control', 'no-store').json({ user: ok ? await me(s.user) : null, expired: !s.ok && s.reason === 'expired' });
  } catch (e) { next(e); }
});

adminAuthRouter.get('/me', async (req, res, next) => {
  try {
    const s = await readSession(req, 'staff');
    if (!s.ok || !isStaffRole(s.user.role)) {
      return res.status(401).json({ error: { code: s.ok ? 'unauthorized' : s.reason === 'expired' ? 'session_expired' : 'unauthorized', message: 'Please sign in' } });
    }
    res.set('Cache-Control', 'no-store').json({ user: await me(s.user) });
  } catch (e) { next(e); }
});

adminAuthRouter.post('/password/forgot', forgotLimiter, validate({ body: forgotPasswordInput }), async (req, res, next) => {
  try {
    await requestReset(req, (req.body as { email: string }).email, 'staff');
    res.status(202).json({ message: 'If that email belongs to a staff account, a reset link is on its way.' });
  } catch (e) { next(e); }
});

adminAuthRouter.post('/password/reset', resetLimiter, validate({ body: resetPasswordInput }), async (req, res, next) => {
  try {
    const { token, password } = req.body as { token: string; password: string };
    await resetPassword(req, token, password, 'staff');
    clearCookie(res, 'staff');
    res.status(204).end();
  } catch (e) { next(e); }
});
