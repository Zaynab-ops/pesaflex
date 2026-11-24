import type { NextFunction, Request, Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { env } from '../config/env.js';
import { HttpError } from '../lib/http.js';

export const securityHeaders = helmet({
  contentSecurityPolicy: {
    useDefaults: true,
    directives: { 'default-src': ["'none'"], 'frame-ancestors': ["'none'"] }, // the API serves JSON only
  },
  crossOriginResourcePolicy: { policy: 'same-site' },
});

/** Strict CORS: only the listed origins, with credentials, and only the methods/headers we use. */
export const strictCors = cors({
  origin(origin, cb) {
    if (!origin || env.corsOrigins.includes(origin)) return cb(null, true);
    cb(new HttpError(403, 'cors', 'Origin not allowed'));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
  allowedHeaders: ['Content-Type', 'X-Requested-With'],
  maxAge: 600,
});

/**
 * CSRF defence, layer 2 (the cookie is already SameSite=Strict): state-changing
 * requests must carry the custom header and, when the browser sends an Origin,
 * it must be one we trust. A cross-site form cannot set custom headers.
 */
export function csrfGuard(req: Request, _res: Response, next: NextFunction) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.get('origin');
  if (req.get('x-requested-with') !== 'pesaflex-web' || (origin && !env.corsOrigins.includes(origin))) {
    return next(new HttpError(403, 'csrf', 'Request blocked'));
  }
  next();
}

const limiter = (windowMin: number, limit: number, key?: (req: Request) => string) =>
  rateLimit({
    skip: () => env.isTest && process.env.RATE_LIMITS !== 'on', // tests opt in to exercise them
    windowMs: windowMin * 60_000,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: key,
    handler: (_req, _res, next) => next(new HttpError(429, 'rate_limited', 'Too many requests, please wait and try again')),
  });

const emailKey = (req: Request) => String(req.body?.email ?? '').toLowerCase().slice(0, 254);
/** Login: 10 attempts per 15 min per IP + e-mail (account lockout handles the rest). */
export const loginLimiter = limiter(15, 10, (req) => `${req.ip}|${emailKey(req)}`);
/** Admin login is tighter: 5 attempts per 15 min per IP + e-mail, and 20 per IP overall. */
export const adminLoginLimiter = limiter(15, 5, (req) => `a|${req.ip}|${emailKey(req)}`);
export const adminLoginIpLimiter = limiter(15, 20, (req) => `aip|${req.ip}`);
/** Sign-up: 5 accounts per hour per IP. */
export const registerLimiter = limiter(60, 5, (req) => `r|${req.ip}`);
/** Reset e-mails: 5 per 15 min per IP + e-mail. */
export const forgotLimiter = limiter(15, 5, (req) => `f|${req.ip}|${emailKey(req)}`);
/** Reset submissions: 10 per 15 min per IP. */
export const resetLimiter = limiter(15, 10, (req) => `rs|${req.ip}`);
/** Support messages from students: 20 per hour each. */
export const ticketLimiter = limiter(60, 20, (req) => `t|${req.user?.id ?? req.ip}`);
/** CSV exports: 20 per hour per staff member. */
export const exportLimiter = limiter(60, 20, (req) => `x|${req.user?.id ?? req.ip}`);
/** All admin API calls: 300 per 15 min per admin. */
export const adminLimiter = limiter(15, 300, (req) => req.user?.id ?? req.ip ?? 'anon');
/** Admin changes (suspend, edit categories, …): 60 per 15 min per admin. */
export const adminWriteLimiter = limiter(15, 60, (req) => `w|${req.user?.id ?? req.ip}`);
