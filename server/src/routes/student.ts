import { Router } from 'express';
import { pool, query } from '../db/pool.js';
import { conflict, badRequest, notFound } from '../lib/http.js';
import { notify } from '../lib/notify.js';
import { getSettings } from '../lib/settings.js';
import { ticketLimiter } from '../middleware/security.js';
import { parseMpesaSms } from '../lib/mpesa.js';
import { daysInMonth, nairobiDay, nairobiMonth } from '../lib/time.js';
import { validate } from '../middleware/validate.js';
import { afterSpendingChange, survivalRouter } from './survival.js';
import { groupsRouter } from './groups.js';
import { extrasRouter } from './extras.js';
import {
  allocationsInput, idParam, monthParam, mpesaSmsInput, newTicketInput, ticketReplyInput, transactionInput,
  type PlanResponse, type StudentTicket, type TransactionInput,
} from '../../../shared/schemas.js';

/**
 * Student routes. Every query is scoped with `user_id = req.user.id` taken from the
 * verified session. No route accepts a user id from the client, which rules out BOLA/IDOR.
 */
export const studentRouter = Router();

const MONTH_RANGE = `(($2 || '-01')::timestamp AT TIME ZONE 'Africa/Nairobi')`;
const MONTH_END = `((($2 || '-01')::timestamp + interval '1 month') AT TIME ZONE 'Africa/Nairobi')`;

studentRouter.get('/categories', async (_req, res, next) => {
  try {
    const { rows } = await query('SELECT id, name, slug, icon, kind FROM categories WHERE is_active ORDER BY sort_order, name');
    res.json({ categories: rows });
  } catch (e) { next(e); }
});

studentRouter.get('/tips', async (_req, res, next) => {
  try {
    const { rows } = await query('SELECT id, title, body FROM tips WHERE is_published ORDER BY updated_at DESC LIMIT 10');
    res.json({ tips: rows });
  } catch (e) { next(e); }
});

studentRouter.get('/plan/:month', validate({ params: monthParam }), async (req, res, next) => {
  try {
    const uid = req.user!.id;
    const { month } = req.params as { month: string };
    const [cats, daily, totals, saved] = await Promise.all([
      query<{ id: string; name: string; slug: string; icon: string | null; budgeted: number; actual: number }>(
        `SELECT c.id, c.name, c.slug, c.icon,
                COALESCE(a.amount_cents, 0) AS budgeted,
                COALESCE((SELECT sum(t.amount_cents) FROM transactions t
                           WHERE t.user_id = $1 AND t.category_id = c.id AND t.type = 'expense' AND t.status = 'successful'
                             AND t.occurred_at >= ${MONTH_RANGE} AND t.occurred_at < ${MONTH_END}), 0) AS actual
           FROM categories c
           LEFT JOIN budget_allocations a ON a.category_id = c.id AND a.user_id = $1 AND a.month = $2
          WHERE c.is_active OR a.amount_cents IS NOT NULL
          ORDER BY c.sort_order, c.name`, [uid, month]),
      query<{ day: number; spent: number }>(
        `SELECT extract(day FROM t.occurred_at AT TIME ZONE 'Africa/Nairobi')::int AS day, sum(t.amount_cents) AS spent
           FROM transactions t
          WHERE t.user_id = $1 AND t.type = 'expense' AND t.status = 'successful'
            AND t.occurred_at >= ${MONTH_RANGE} AND t.occurred_at < ${MONTH_END}
          GROUP BY 1 ORDER BY 1`, [uid, month]),
      query<{ income: number; expense: number }>(
        `SELECT COALESCE(sum(amount_cents) FILTER (WHERE type = 'income'), 0) AS income,
                COALESCE(sum(amount_cents) FILTER (WHERE type = 'expense'), 0) AS expense
           FROM transactions WHERE user_id = $1 AND status = 'successful'`, [uid]),
      // saved = the older single savings balance plus everything put into savings goals
      query<{ amount_cents: number }>(
        `SELECT COALESCE((SELECT amount_cents FROM savings WHERE user_id = $1), 0)
              + COALESCE((SELECT sum(d.amount_cents) FROM goal_deposits d JOIN savings_goals g ON g.id = d.goal_id WHERE g.user_id = $1), 0) AS amount_cents`, [uid]),
    ]);
    const n = daysInMonth(month);
    const byDay = new Map(daily.rows.map((r) => [r.day, Number(r.spent)]));
    const categories = cats.rows.map((c) => ({
      id: c.id, name: c.name, slug: c.slug, icon: c.icon, budgetedCents: Number(c.budgeted), actualCents: Number(c.actual),
    }));
    const body: PlanResponse = {
      month,
      daysInMonth: n,
      today: month === nairobiMonth() ? nairobiDay() : null,
      categories,
      daily: Array.from({ length: n }, (_, i) => ({ day: i + 1, spentCents: byDay.get(i + 1) ?? 0 })),
      overview: {
        balanceCents: Number(totals.rows[0]!.income) - Number(totals.rows[0]!.expense),
        monthlySpentCents: categories.reduce((s, c) => s + c.actualCents, 0),
        totalSavedCents: Number(saved.rows[0]?.amount_cents ?? 0),
        budgetLimitCents: categories.reduce((s, c) => s + c.budgetedCents, 0),
      },
    };
    res.set('Cache-Control', 'no-store').json(body);
  } catch (e) { next(e); }
});

studentRouter.put('/plan/:month/allocations', validate({ params: monthParam, body: allocationsInput }), async (req, res, next) => {
  const client = await pool.connect();
  try {
    const uid = req.user!.id;
    const { month } = req.params as { month: string };
    const { allocations } = req.body as { allocations: { categoryId: string; amountCents: number }[] };
    // only active, existing categories may be budgeted
    const ids = allocations.map((a) => a.categoryId);
    const { rows } = await client.query<{ id: string }>('SELECT id FROM categories WHERE is_active AND id = ANY($1::uuid[])', [ids]);
    if (rows.length !== ids.length) throw badRequest('Unknown or inactive category');
    await client.query('BEGIN');
    for (const a of allocations) {
      await client.query(
        `INSERT INTO budget_allocations (user_id, month, category_id, amount_cents) VALUES ($1, $2, $3, $4)
         ON CONFLICT (user_id, month, category_id) DO UPDATE SET amount_cents = EXCLUDED.amount_cents, updated_at = now()`,
        [uid, month, a.categoryId, a.amountCents]);
    }
    await client.query('COMMIT');
    res.status(204).end();
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    next(e);
  } finally {
    client.release();
  }
});

studentRouter.post('/transactions', validate({ body: transactionInput }), async (req, res, next) => {
  try {
    const t = req.body as TransactionInput;
    const settings = await getSettings();
    if (t.amountCents > settings.transactions.maxEntryCents) {
      throw badRequest(`A single entry can be at most KSh ${(settings.transactions.maxEntryCents / 100).toLocaleString('en-KE')}`);
    }
    if (t.mpesaCode && !settings.transactions.mpesaImportEnabled) throw badRequest('M-Pesa import is turned off at the moment');
    if (t.categoryId) {
      const { rowCount } = await query('SELECT 1 FROM categories WHERE id = $1 AND is_active', [t.categoryId]);
      if (!rowCount) throw badRequest('Unknown or inactive category');
    }
    // an offline entry uploaded twice (the first reply was lost) is recorded once
    if (t.clientRef) {
      const { rows: [dup] } = await query<{ id: string; reference: string }>('SELECT id, reference FROM transactions WHERE user_id = $1 AND client_ref = $2', [req.user!.id, t.clientRef]);
      if (dup) return res.status(200).json({ id: dup.id, reference: dup.reference, plan: null, duplicate: true });
    }
    if (t.mpesaCode) {
      const { rowCount } = await query('SELECT 1 FROM transactions WHERE user_id = $1 AND mpesa_code = $2', [req.user!.id, t.mpesaCode]);
      if (rowCount) throw conflict('This M-Pesa transaction has already been recorded');
    }
    if (t.receiptId) {
      const { rowCount } = await query('SELECT 1 FROM receipts WHERE id = $1 AND user_id = $2 AND transaction_id IS NULL', [t.receiptId, req.user!.id]);
      if (!rowCount) throw badRequest('That receipt was not found or is already used');
    }
    const source = t.receiptId ? 'receipt' : t.mpesaCode ? 'mpesa_sms' : t.queuedOffline ? 'offline' : 'manual';
    const { rows: [row] } = await query<{ id: string; reference: string }>(
      `INSERT INTO transactions (user_id, type, amount_cents, category_id, tag, note, mpesa_code, occurred_at, source, client_ref)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id, reference`,
      [req.user!.id, t.type, t.amountCents, t.categoryId, t.tag, t.note, t.mpesaCode, t.occurredAt, source, t.clientRef ?? null]);
    if (t.receiptId) await query('UPDATE receipts SET transaction_id = $2 WHERE id = $1', [t.receiptId, row!.id]);
    // what the model suggested and what the student chose: training data for the next model (no amounts)
    if (t.type === 'expense' && t.suggestedSlug !== undefined && t.note) {
      await query(
        `INSERT INTO category_feedback (user_id, text, suggested_slug, chosen_slug) SELECT $1, $2, $3, slug FROM categories WHERE id = $4`,
        [req.user!.id, t.note.slice(0, 200), t.suggestedSlug, t.categoryId]);
    }
    // the survival plan's position and alerts update straight away
    const plan = t.type === 'expense' ? await afterSpendingChange(req.user!.id) : null;
    res.status(201).json({ id: row!.id, reference: row!.reference, plan });
  } catch (e) { next(e); }
});

studentRouter.post('/transactions/mpesa/parse', validate({ body: mpesaSmsInput }), async (req, res, next) => {
  try {
    if (!(await getSettings()).transactions.mpesaImportEnabled) throw badRequest('M-Pesa import is turned off at the moment');
    const draft = parseMpesaSms((req.body as { sms: string }).sms);
    if (!draft) throw badRequest('That does not look like an M-Pesa confirmation message');
    res.json({ draft });
  } catch (e) { next(e); }
});

// ---------- help and support ----------
const TICKET_COLS = `t.id, t.reference, t.subject, t.category, t.status, t.created_at AS "createdAt", t.updated_at AS "updatedAt"`;

studentRouter.get('/support/tickets', async (req, res, next) => {
  try {
    const { rows } = await query<StudentTicket>(
      `SELECT ${TICKET_COLS} FROM support_tickets t WHERE t.user_id = $1 ORDER BY t.updated_at DESC LIMIT 50`, [req.user!.id]);
    res.set('Cache-Control', 'no-store').json({ tickets: rows });
  } catch (e) { next(e); }
});

studentRouter.post('/support/tickets', ticketLimiter, validate({ body: newTicketInput }), async (req, res, next) => {
  const client = await pool.connect();
  try {
    const { subject, category, body } = req.body as { subject: string; category: string; body: string };
    await client.query('BEGIN');
    const { rows: [t] } = await client.query<{ id: string; reference: string }>(
      `INSERT INTO support_tickets (user_id, subject, category) VALUES ($1, $2, $3) RETURNING id, reference`,
      [req.user!.id, subject, category]);
    await client.query(
      `INSERT INTO support_messages (ticket_id, author_id, from_staff, body) VALUES ($1, $2, false, $3)`, [t!.id, req.user!.id, body]);
    await client.query('COMMIT');
    await notify({ kind: 'support_ticket', title: `New support request ${t!.reference}`, body: subject, target: { type: 'ticket', id: t!.id } });
    res.status(201).json({ id: t!.id, reference: t!.reference });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    next(e);
  } finally { client.release(); }
});

studentRouter.get('/support/tickets/:id', validate({ params: idParam }), async (req, res, next) => {
  try {
    // scoped to the signed-in student: another student's ticket id returns 404, not 403
    const { rows: [t] } = await query<StudentTicket>(
      `SELECT ${TICKET_COLS} FROM support_tickets t WHERE t.id = $1 AND t.user_id = $2`, [req.params.id, req.user!.id]);
    if (!t) throw notFound('Support request');
    const { rows: messages } = await query(
      `SELECT m.id, m.from_staff AS "fromStaff", CASE WHEN m.from_staff THEN 'PesaFlex Support' ELSE u.full_name END AS "authorName",
              m.body, m.created_at AS "createdAt"
         FROM support_messages m JOIN users u ON u.id = m.author_id
        WHERE m.ticket_id = $1 AND NOT m.internal ORDER BY m.created_at`, [t.id]);
    res.set('Cache-Control', 'no-store').json({ ticket: { ...t, messages } });
  } catch (e) { next(e); }
});

studentRouter.post('/support/tickets/:id/messages', ticketLimiter, validate({ params: idParam, body: ticketReplyInput }), async (req, res, next) => {
  try {
    const { rows: [t] } = await query<{ id: string; status: string }>(
      `SELECT id, status FROM support_tickets WHERE id = $1 AND user_id = $2`, [req.params.id, req.user!.id]);
    if (!t) throw notFound('Support request');
    if (t.status === 'closed') throw badRequest('This request is closed. Start a new one if you still need help.');
    await query(`INSERT INTO support_messages (ticket_id, author_id, from_staff, body) VALUES ($1, $2, false, $3)`,
      [t.id, req.user!.id, (req.body as { body: string }).body]);
    // a student reply re-opens a resolved or waiting request
    await query(`UPDATE support_tickets SET updated_at = now(),
                   status = CASE WHEN status IN ('resolved', 'waiting_on_student') THEN 'open' ELSE status END,
                   resolved_at = CASE WHEN status = 'resolved' THEN NULL ELSE resolved_at END
                 WHERE id = $1`, [t.id]);
    res.status(201).end();
  } catch (e) { next(e); }
});

// funding, survival plans, goals, alerts, support directory, expense list and profile
studentRouter.use(survivalRouter);
// group savings, peer loans and M-Pesa payment status
studentRouter.use(groupsRouter);
// receipts, category suggestions, alert channels, push, data export and account deletion
studentRouter.use(extrasRouter);
