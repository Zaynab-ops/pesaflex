import { darajaMode } from '../../lib/daraja.js';
import { Router } from 'express';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { query } from '../../db/pool.js';
import { audit } from '../../lib/audit.js';
import { HttpError } from '../../lib/http.js';
import { mailConfigured } from '../../lib/mailer.js';
import { notify } from '../../lib/notify.js';
import { getSettings, saveSetting } from '../../lib/settings.js';
import { requirePermission } from '../../middleware/auth.js';
import { adminWriteLimiter } from '../../middleware/security.js';
import { validate } from '../../middleware/validate.js';
import { settingsUpdateInput, type SettingsResponse } from '../../../../shared/admin.js';
import { SENSITIVE_SETTINGS, SETTINGS_KEYS, settingsSchemas, SUPPORTED_CURRENCIES, type SettingsKey } from '../../../../shared/settings.js';

export const settingsRouter = Router();

settingsRouter.get('/', requirePermission('settings.view'), async (_req, res, next) => {
  try {
    const { rows } = await query<{ key: string; updated_at: string; email: string | null }>(
      'SELECT s.key, s.updated_at, u.email FROM settings s LEFT JOIN users u ON u.id = s.updated_by');
    const body: SettingsResponse = {
      settings: await getSettings(),
      updated: Object.fromEntries(rows.map((r) => [r.key, { at: r.updated_at, by: r.email }])),
      currencies: SUPPORTED_CURRENCIES,
      environment: { emailConfigured: mailConfigured(), paymentProviderConnected: ['sandbox', 'production'].includes(darajaMode()), mpesaMode: darajaMode(), adminIpAllowlist: env.adminIpAllowlist.length > 0 },
    };
    res.json(body);
  } catch (e) { next(e); }
});

/**
 * Replace one settings group. Every group needs settings.manage; groups that affect all users
 * or account security also need `confirm: true` (the UI asks for it). Changes are audited with
 * the before and after values.
 */
settingsRouter.put('/:key', requirePermission('settings.manage'), adminWriteLimiter,
  validate({ params: z.object({ key: z.enum(SETTINGS_KEYS as [SettingsKey, ...SettingsKey[]]) }).strict(), body: settingsUpdateInput }),
  async (req, res, next) => {
    try {
      const key = req.params.key as SettingsKey;
      const { value, confirm } = req.body as { value: Record<string, unknown>; confirm?: boolean };
      if (SENSITIVE_SETTINGS.includes(key) && confirm !== true) {
        throw new HttpError(428, 'confirmation_required', 'Confirm this change: it affects every student or account security');
      }
      const parsed = settingsSchemas[key].safeParse(value);
      if (!parsed.success) {
        throw new HttpError(400, 'bad_request', 'Invalid settings', parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
      }
      const before = (await getSettings())[key];
      await saveSetting(key, parsed.data as never, req.user!.id);
      const changed = Object.keys(parsed.data).filter((k) => JSON.stringify((before as Record<string, unknown>)[k]) !== JSON.stringify((parsed.data as Record<string, unknown>)[k]));
      await audit(req, 'settings.update', { type: 'settings', id: key }, { changed, before, after: parsed.data });
      if (key === 'maintenance' && changed.includes('enabled')) {
        await notify({ kind: 'admin_event', severity: 'critical', title: `Maintenance mode turned ${(parsed.data as { enabled: boolean }).enabled ? 'on' : 'off'}`, body: `By ${req.user!.email}` });
      } else if (changed.length) {
        await notify({ kind: 'admin_event', title: `Settings changed: ${key}`, body: `${changed.join(', ')} by ${req.user!.email}` });
      }
      res.json({ settings: await getSettings() });
    } catch (e) { next(e); }
  });
