import { Router, type Request } from 'express';
import multer from 'multer';
import { pool, query } from '../db/pool.js';
import { pushConfigured, smsConfigured } from '../lib/alerts.js';
import { audit } from '../lib/audit.js';
import { predictCategory, modelInfo } from '../lib/classifier.js';
import { darajaMode } from '../lib/daraja.js';
import { badRequest, notFound } from '../lib/http.js';
import { decrypt, encrypt, ocrProvider, readReceipt, sniffImage } from '../lib/ocr.js';
import { hashPassword, verifyPassword } from '../lib/passwords.js';
import { revokeUserSessions, clearCookie } from '../lib/sessions.js';
import { validate } from '../middleware/validate.js';
import { env } from '../config/env.js';
import {
  alertPrefsInput, categoriseInput, deleteAccountInput, pushSubscriptionInput,
  type AlertPrefs, type CategorySuggestion, type ReceiptScan,
} from '../../../shared/groups.js';
import { idParam } from '../../../shared/schemas.js';
import { randomBytes } from 'node:crypto';
import { rateLimit } from 'express-rate-limit';

/**
 * Receipt scanning, category suggestions, alert channels and quiet hours, web push, and the
 * student's data-protection rights (export and account deletion). Mounted under /api/student.
 */
export const extrasRouter = Router();
const uid = (req: Request) => req.user!.id;

// ===================================================================== category suggestions
async function suggestion(text: string): Promise<CategorySuggestion> {
  const p = predictCategory(text);
  if (!p || p.confidence < 0.4) return { categoryId: null, slug: null, name: null, confidence: p?.confidence ?? 0 };
  const { rows: [c] } = await query<{ id: string; name: string }>('SELECT id, name FROM categories WHERE slug = $1 AND is_active', [p.slug]);
  return c ? { categoryId: c.id, slug: p.slug, name: c.name, confidence: Math.round(p.confidence * 1000) / 1000 } : { categoryId: null, slug: null, name: null, confidence: 0 };
}
extrasRouter.post('/categorise', validate({ body: categoriseInput }), async (req, res, next) => {
  try { res.json({ suggestion: await suggestion((req.body as { text: string }).text) }); } catch (e) { next(e); }
});

// ===================================================================== receipts
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024, files: 1, fields: 0 } });
// OCR is CPU-heavy: a few scans a minute per student is plenty
const scanLimiter = rateLimit({ windowMs: 60_000, limit: 6, keyGenerator: (req) => (req as Request).user?.id ?? req.ip ?? '', standardHeaders: true, legacyHeaders: false,
  skip: () => env.isTest, message: { error: { code: 'rate_limited', message: 'Too many scans. Wait a minute and try again.' } } });

extrasRouter.post('/receipts', scanLimiter, (req, res, next) => upload.single('image')(req, res, (err) => {
  if (err) return next(badRequest(err.code === 'LIMIT_FILE_SIZE' ? 'The photo is too large (2 MB at most)' : 'Could not read the upload'));
  next();
}), async (req, res, next) => {
  try {
    const f = req.file;
    if (!f) throw badRequest('Attach a photo of the receipt');
    const mime = sniffImage(f.buffer);
    if (!mime) throw badRequest('Use a JPEG, PNG or WebP photo');
    const t0 = Date.now();
    let fields;
    try { fields = await readReceipt(f.buffer, mime); }
    catch { fields = { provider: ocrProvider(), merchant: null, totalCents: null, date: null, confidence: 0 } as const; }
    const { enc, iv, tag } = encrypt(f.buffer);
    const { rows: [r] } = await query<{ id: string }>(
      `INSERT INTO receipts (user_id, image_enc, image_iv, image_tag, mime, bytes, ocr_provider, merchant, total_cents, receipt_date, confidence)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
      [uid(req), enc, iv, tag, mime, f.size, fields.provider, fields.merchant, fields.totalCents, fields.date, fields.confidence]);
    const sug = fields.merchant ? await suggestion(fields.merchant) : null;
    const scan: ReceiptScan = {
      id: r!.id, provider: fields.provider, merchant: fields.merchant, totalCents: fields.totalCents, date: fields.date, confidence: fields.confidence,
      suggestedCategoryId: sug?.categoryId ?? null, suggestedCategoryConfidence: sug?.confidence ?? null,
    };
    res.set('Server-Timing', `ocr;dur=${Date.now() - t0}`).status(201).json({ receipt: scan });
  } catch (e) { next(e); }
});

/** Only the owner can see a receipt image; it is decrypted on the way out and never cached. */
extrasRouter.get('/receipts/:id/image', validate({ params: idParam }), async (req, res, next) => {
  try {
    const { rows: [r] } = await query<{ image_enc: Buffer; image_iv: Buffer; image_tag: Buffer; mime: string }>(
      'SELECT image_enc, image_iv, image_tag, mime FROM receipts WHERE id = $1 AND user_id = $2', [req.params.id, uid(req)]);
    if (!r) throw notFound('Receipt');
    res.set({ 'Content-Type': r.mime, 'Cache-Control': 'no-store', 'Content-Disposition': 'inline' }).send(decrypt(r.image_enc, r.image_iv, r.image_tag));
  } catch (e) { next(e); }
});

// ===================================================================== alert channels and quiet hours (FR2)
extrasRouter.get('/alert-preferences', async (req, res, next) => {
  try {
    const { rows: [u] } = await query<{ alert_channels: string[]; quiet_start: string | null; quiet_end: string | null; phone: string | null }>(
      `SELECT alert_channels, to_char(quiet_start, 'HH24:MI') AS quiet_start, to_char(quiet_end, 'HH24:MI') AS quiet_end, phone FROM users WHERE id = $1`, [uid(req)]);
    res.json({
      preferences: { alertChannels: u!.alert_channels, quietStart: u!.quiet_start, quietEnd: u!.quiet_end },
      available: { push: pushConfigured(), sms: smsConfigured(), email: true, hasPhone: !!u!.phone },
    });
  } catch (e) { next(e); }
});
extrasRouter.put('/alert-preferences', validate({ body: alertPrefsInput }), async (req, res, next) => {
  try {
    const p = req.body as AlertPrefs;
    if (p.alertChannels.includes('sms')) {
      const { rows: [u] } = await query<{ phone: string | null }>('SELECT phone FROM users WHERE id = $1', [uid(req)]);
      if (!u?.phone) throw badRequest('Add your phone number before choosing SMS', [{ path: 'alertChannels', message: 'Add your phone number first' }]);
    }
    await query('UPDATE users SET alert_channels = $2, quiet_start = $3, quiet_end = $4 WHERE id = $1', [uid(req), p.alertChannels, p.quietStart, p.quietEnd]);
    res.json({ preferences: p });
  } catch (e) { next(e); }
});

extrasRouter.get('/push/key', (_req, res) => res.json({ publicKey: env.VAPID_PUBLIC_KEY ?? null }));
extrasRouter.post('/push/subscribe', validate({ body: pushSubscriptionInput }), async (req, res, next) => {
  try {
    const s = req.body as { endpoint: string; keys: { p256dh: string; auth: string } };
    await query(
      `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES ($1, $2, $3, $4)
       ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth`,
      [uid(req), s.endpoint, s.keys.p256dh, s.keys.auth]);
    await query(`UPDATE users SET alert_channels = array(SELECT DISTINCT unnest(alert_channels || '{push}')) WHERE id = $1`, [uid(req)]);
    res.status(201).json({ ok: true });
  } catch (e) { next(e); }
});
extrasRouter.post('/push/unsubscribe', validate({ body: pushSubscriptionInput.pick({ endpoint: true }) }), async (req, res, next) => {
  try {
    await query('DELETE FROM push_subscriptions WHERE user_id = $1 AND endpoint = $2', [uid(req), (req.body as { endpoint: string }).endpoint]);
    res.status(204).end();
  } catch (e) { next(e); }
});

/** What is switched on, so the app can show only what works (e.g. "M-Pesa simulation"). */
extrasRouter.get('/capabilities', (_req, res) => {
  res.json({ mpesa: darajaMode(), receipts: ocrProvider(), push: pushConfigured(), sms: smsConfigured(), model: modelInfo() });
});

// ===================================================================== data protection (NFR4)
/** Everything PesaFlex holds about the student, as one JSON file (receipt images excluded; they can be opened in the app). */
extrasRouter.get('/export', async (req, res, next) => {
  try {
    const id = uid(req);
    const q = async (sql: string) => (await query(sql, [id])).rows;
    const data = {
      exportedAt: new Date().toISOString(),
      profile: (await q(`SELECT email, full_name, phone, university, created_at, consent_at, alert_channels, quiet_start, quiet_end FROM users WHERE id = $1`))[0],
      transactions: await q(`SELECT t.reference, t.type, t.amount_cents, c.name AS category, t.tag, t.note, t.mpesa_code, t.occurred_at, t.status, t.source
                               FROM transactions t LEFT JOIN categories c ON c.id = t.category_id WHERE t.user_id = $1 ORDER BY t.occurred_at`),
      fundingEvents: await q(`SELECT source, amount_cents, received_on, period_end, note, created_at FROM funding_events WHERE user_id = $1`),
      plans: await q(`SELECT id, status, start_date, end_date, funding_cents, essentials_cents, buffer_cents, goals_cents, flexible_cents, daily_limit_cents FROM survival_plans WHERE user_id = $1`),
      essentials: await q(`SELECT e.plan_id, e.name, e.amount_cents, e.due_date, e.is_paid FROM plan_essentials e JOIN survival_plans p ON p.id = e.plan_id WHERE p.user_id = $1`),
      goals: await q(`SELECT g.name, g.target_cents, g.deadline, g.archived_at,
                             (SELECT coalesce(sum(amount_cents), 0) FROM goal_deposits d WHERE d.goal_id = g.id) AS saved_cents FROM savings_goals g WHERE g.user_id = $1`),
      alerts: await q(`SELECT type, severity, message, is_read, created_at FROM student_alerts WHERE user_id = $1 ORDER BY created_at`),
      groups: await q(`SELECT g.name, m.role, m.joined_at, m.left_at FROM group_members m JOIN savings_groups g ON g.id = m.group_id WHERE m.user_id = $1`),
      groupLedger: await q(`SELECT g.name AS group_name, l.kind, l.amount_cents, l.created_at FROM group_ledger l JOIN savings_groups g ON g.id = l.group_id WHERE l.user_id = $1`),
      loans: await q(`SELECT g.name AS group_name, l.principal_cents, l.fee_cents, l.purpose, l.status, l.requested_at, l.disbursed_at, l.repaid_at
                        FROM loans l JOIN savings_groups g ON g.id = l.group_id WHERE l.borrower_id = $1`),
      payments: await q(`SELECT kind, amount_cents, status, mpesa_receipt, simulated, created_at FROM payment_requests WHERE user_id = $1`),
      receipts: await q(`SELECT id, merchant, total_cents, receipt_date, ocr_provider, created_at FROM receipts WHERE user_id = $1`),
      supportRequests: await q(`SELECT reference, subject, status, created_at FROM support_tickets WHERE user_id = $1`),
    };
    await audit(req, 'privacy.export', { type: 'user', id });
    res.set({ 'Content-Disposition': `attachment; filename="pesaflex-my-data-${new Date().toISOString().slice(0, 10)}.json"`, 'Cache-Control': 'no-store' }).json(data);
  } catch (e) { next(e); }
});

/**
 * Deletes the account. Financial records cannot be deleted (they are immutable for audit), so the
 * person is removed instead: name, e-mail, phone and university are erased, receipt images,
 * push subscriptions and saved corrections are deleted, sessions end and sign-in stops working.
 */
extrasRouter.post('/account/delete', validate({ body: deleteAccountInput }), async (req, res, next) => {
  const client = await pool.connect();
  try {
    const id = uid(req);
    const { rows: [u] } = await client.query<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = $1', [id]);
    if (!u || !(await verifyPassword(u.password_hash, (req.body as { password: string }).password))) {
      throw badRequest('Password is incorrect', [{ path: 'password', message: 'Password is incorrect' }]);
    }
    const { rowCount: open } = await client.query(`SELECT 1 FROM loans WHERE borrower_id = $1 AND status IN ('voting', 'approved', 'disbursing', 'disbursed')`, [id]);
    if (open) throw badRequest('Repay or cancel your group loan before deleting your account');
    const { rowCount: chair } = await client.query(
      `SELECT 1 FROM group_members m WHERE m.user_id = $1 AND m.role = 'chair' AND m.left_at IS NULL
          AND EXISTS (SELECT 1 FROM group_members o WHERE o.group_id = m.group_id AND o.user_id <> $1 AND o.left_at IS NULL)`, [id]);
    if (chair) throw badRequest('Hand over or close your savings group before deleting your account');
    await client.query('BEGIN');
    await client.query(
      `UPDATE users SET email = $2, full_name = 'Deleted student', phone = NULL, university = NULL, status = 'deleted', deleted_at = now(),
              password_hash = $3, alert_channels = '{in_app}', quiet_start = NULL, quiet_end = NULL, token_version = token_version + 1
        WHERE id = $1`, [id, `deleted-${id}@deleted.invalid`, await hashPassword(randomBytes(32).toString('base64url'))]);
    await client.query('DELETE FROM receipts WHERE user_id = $1', [id]);
    await client.query('DELETE FROM push_subscriptions WHERE user_id = $1', [id]);
    await client.query('DELETE FROM category_feedback WHERE user_id = $1', [id]);
    await client.query('UPDATE group_members SET left_at = now() WHERE user_id = $1 AND left_at IS NULL', [id]);
    await client.query('COMMIT');
    await revokeUserSessions(id, 'account_deleted');
    await audit(req, 'privacy.account_deleted', { type: 'user', id });
    clearCookie(res, 'student');
    res.status(204).end();
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    next(e);
  } finally { client.release(); }
});
