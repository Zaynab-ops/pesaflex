import { Router } from 'express';
import { login, register, requestReset, resetPassword } from '../lib/accounts.js';
import { audit } from '../lib/audit.js';
import { clearCookie, readSession, revokeSession } from '../lib/sessions.js';
import { authenticateStudent } from '../middleware/auth.js';
import { maintenanceGate } from '../middleware/maintenance.js';
import { forgotLimiter, loginLimiter, registerLimiter, resetLimiter } from '../middleware/security.js';
import { validate } from '../middleware/validate.js';
import { forgotPasswordInput, loginInput, registerInput, resetPasswordInput, type SessionUser } from '../../../shared/schemas.js';

/** Student sign-in, sign-up and password reset. Staff accounts are refused here. */
export const authRouter = Router();
const toUser = (u: SessionUser) => ({ id: u.id, role: u.role, fullName: u.fullName, email: u.email }) satisfies SessionUser;

authRouter.post('/register', registerLimiter, maintenanceGate, validate({ body: registerInput }), async (req, res, next) => {
  try {
    const u = await register(req, res, req.body);
    res.status(201).json({ user: toUser(u) });
  } catch (e) { next(e); }
});

authRouter.post('/login', loginLimiter, maintenanceGate, validate({ body: loginInput }), async (req, res, next) => {
  try {
    const { email, password } = req.body as { email: string; password: string };
    res.json({ user: toUser(await login(req, res, 'student', email, password)) });
  } catch (e) { next(e); }
});

// ends the server session and clears the cookie; works even if the session already expired
authRouter.post('/logout', async (req, res, next) => {
  try {
    const s = await readSession(req, 'student');
    if (s.ok) {
      req.user = s.user;
      await revokeSession(s.user.sessionId, 'logout');
      await audit(req, 'auth.logout', { type: 'user', id: s.user.id }, { area: 'student' });
    }
    clearCookie(res, 'student');
    res.status(204).end();
  } catch (e) { next(e); }
});

/** Who is signed in, without an error when nobody is: { user: null } for no or expired session. */
authRouter.get('/session', async (req, res, next) => {
  try {
    const s = await readSession(req, 'student');
    res.set('Cache-Control', 'no-store').json({ user: s.ok && s.user.role === 'student' ? toUser(s.user) : null });
  } catch (e) { next(e); }
});

authRouter.get('/me', authenticateStudent, (req, res) => {
  res.set('Cache-Control', 'no-store').json({ user: toUser(req.user!) });
});

authRouter.post('/password/forgot', forgotLimiter, validate({ body: forgotPasswordInput }), async (req, res, next) => {
  try {
    await requestReset(req, (req.body as { email: string }).email, 'student');
    res.status(202).json({ message: 'If that email has a PesaFlex account, a reset link is on its way.' });
  } catch (e) { next(e); }
});

authRouter.post('/password/reset', resetLimiter, validate({ body: resetPasswordInput }), async (req, res, next) => {
  try {
    const { token, password } = req.body as { token: string; password: string };
    await resetPassword(req, token, password, 'student');
    clearCookie(res, 'student');
    res.status(204).end();
  } catch (e) { next(e); }
});
