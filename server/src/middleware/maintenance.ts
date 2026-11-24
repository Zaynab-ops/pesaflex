import type { NextFunction, Request, Response } from 'express';
import { HttpError } from '../lib/http.js';
import { getSettings } from '../lib/settings.js';

/** While maintenance mode is on, the student app and student sign-in answer 503. Staff are not affected. */
export async function maintenanceGate(_req: Request, _res: Response, next: NextFunction) {
  try {
    const s = await getSettings();
    if (s.maintenance.enabled) return next(new HttpError(503, 'maintenance', s.maintenance.message));
    next();
  } catch (e) { next(e); }
}
