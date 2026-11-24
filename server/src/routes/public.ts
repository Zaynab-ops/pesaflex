import { Router } from 'express';
import { getSettings } from '../lib/settings.js';
import type { PublicStatus } from '../../../shared/schemas.js';

/** Non-sensitive platform status the student app needs before sign-in (maintenance banner, sign-up form). */
export const publicRouter = Router();

publicRouter.get('/status', async (_req, res, next) => {
  try {
    const s = await getSettings();
    const body: PublicStatus = {
      maintenance: s.maintenance,
      registrationOpen: s.accounts.registrationOpen,
      passwordMinLength: s.accounts.passwordMinLength,
      supportEmail: s.platform.supportEmail,
      announcement: s.platform.announcement,
      mpesaImportEnabled: s.transactions.mpesaImportEnabled,
      maxEntryCents: s.transactions.maxEntryCents,
    };
    res.set('Cache-Control', 'no-store').json(body);
  } catch (e) { next(e); }
});
