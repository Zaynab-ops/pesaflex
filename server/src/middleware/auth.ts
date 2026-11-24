import type { NextFunction, Request, Response } from 'express';
import { audit } from '../lib/audit.js';
import { HttpError } from '../lib/http.js';
import { notify } from '../lib/notify.js';
import { readSession, type SessionKind } from '../lib/sessions.js';
import { can, isStaffRole, type Permission } from '../../../shared/permissions.js';

const expired = () => new HttpError(401, 'session_expired', 'Your session has ended. Please sign in again.');
const signIn = () => new HttpError(401, 'unauthorized', 'Please sign in');
const forbidden = () => new HttpError(403, 'forbidden', 'You do not have access to this resource');

/** Student area: requires a student session from the student cookie. */
export async function authenticateStudent(req: Request, _res: Response, next: NextFunction) {
  try {
    const r = await readSession(req, 'student');
    if (!r.ok) throw r.reason === 'expired' ? expired() : signIn();
    if (r.user.role !== 'student') throw forbidden();
    req.user = r.user;
    next();
  } catch (e) { next(e); }
}

/**
 * Admin area gate. Needs a staff session from the admin-only cookie and a staff role.
 * A signed-in student who calls an admin endpoint gets 403, and the attempt is logged and
 * raised as suspicious activity. Finding the /admin URL gives an attacker nothing.
 */
export async function authenticateStaff(req: Request, _res: Response, next: NextFunction) {
  try {
    const r = await readSession(req, 'staff');
    if (r.ok && isStaffRole(r.user.role)) { req.user = r.user; return next(); }
    const student = await readSession(req, 'student' satisfies SessionKind);
    if (student.ok) {
      req.user = student.user;
      await audit(req, 'security.forbidden', { type: 'route', id: `${req.method} ${req.originalUrl.split('?')[0]}` }, {}, 'denied');
      await notify({
        kind: 'suspicious_activity', severity: 'warning',
        title: 'A student account tried to use the admin API',
        body: `${student.user.email} called ${req.method} ${req.originalUrl.split('?')[0]}`,
        target: { type: 'user', id: student.user.id },
        throttle: { key: `forbidden:${student.user.id}`, minutes: 60 },
      });
      req.user = undefined;
      throw forbidden();
    }
    throw !r.ok && r.reason === 'expired' ? expired() : signIn();
  } catch (e) { next(e); }
}

/** Permission gate for one admin endpoint. Mount after `authenticateStaff`. Denials are audited. */
export function requirePermission(...perms: Permission[]) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) return next(signIn());
    if (perms.every((p) => can(req.user!.role, p))) return next();
    await audit(req, 'security.permission_denied', { type: 'route', id: `${req.method} ${req.baseUrl}${req.path}` },
      { needed: perms }, 'denied').catch(() => {});
    next(forbidden());
  };
}

/** Optional network allow-list for the admin API (ADMIN_IP_ALLOWLIST). Simple prefix match on IPv4 /8, /16, /24 or exact IPs. */
export function adminIpGuard(allow: string[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (allow.length === 0) return next();
    const ip = (req.ip ?? '').replace(/^::ffff:/, '');
    const ok = allow.some((rule) => {
      const [base, bits] = rule.split('/');
      if (!bits) return ip === base;
      const keep = Number(bits) / 8;
      return base!.split('.').slice(0, keep).join('.') === ip.split('.').slice(0, keep).join('.');
    });
    return ok ? next() : next(new HttpError(404, 'not_found', 'Not found')); // do not reveal that an admin API exists
  };
}
