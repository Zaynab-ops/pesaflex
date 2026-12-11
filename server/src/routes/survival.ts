import { Router, type Request } from 'express';
import type { PoolClient } from 'pg';
import { inTransaction, pool, query } from '../db/pool.js';
import { raiseAlert, type AlertType, type Severity } from '../lib/alerts.js';
import { audit } from '../lib/audit.js';
import { badRequest, conflict, notFound } from '../lib/http.js';
import { getSettings } from '../lib/settings.js';
import { addDays, buildPlan, planStatus } from '../lib/survival.js';
import { nairobiDate } from '../lib/time.js';
import { validate } from '../middleware/validate.js';
import {
  FUNDING_LABELS, RESOURCE_TYPES, depositInput, essentialPaidInput, expenseListQuery, fundingInput, goalInput, planInput,
  profileInput, removeEntryInput,
  type ExpenseRow, type FundingInput, type FundingSource, type Goal, type PlanInput, type PlanPreview, type StudentAlert,
  type SupportResource, type SurvivalPlan,
} from '../../../shared/planning.js';
import { idParam } from '../../../shared/schemas.js';
import { z } from 'zod';

/**
 * Survival planning for students (the SFSP app's features): funding events, survival plans,
 * savings goals, alerts, the support directory, the expense list and the student's profile.
 * Mounted under /api/student behind the student session, so every query is scoped to req.user.
 */
export const survivalRouter = Router();
const uid = (req: Request) => req.user!.id;
const dayOf = (col: string) => `to_char(${col} AT TIME ZONE 'Africa/Nairobi', 'YYYY-MM-DD')`;
const inPeriod = (col: string, a: string, b: string) =>
  `${col} >= (${a}::date::timestamp AT TIME ZONE 'Africa/Nairobi') AND ${col} < ((${b}::date + 1)::timestamp AT TIME ZONE 'Africa/Nairobi')`;

/** Funding sources map onto the income tags the rest of PesaFlex already uses. */
const INCOME_TAG: Record<FundingSource, string> = {
  HELB_LOAN: 'HELB_DISBURSEMENT', FAMILY: 'PARENT_ALLOWANCE', PART_TIME_JOB: 'SIDE_HUSTLE', BURSARY: 'MANUAL', SCHOLARSHIP: 'MANUAL', OTHER: 'MANUAL',
};

// ===================================================================== funding events
survivalRouter.post('/funding', validate({ body: fundingInput }), async (req, res, next) => {
  try {
    const f = req.body as FundingInput;
    await checkFunding(f);
    const { rows: [row] } = await query<{ id: string }>(
      `INSERT INTO funding_events (user_id, source, amount_cents, received_on, period_end, note)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`, [uid(req), f.source, f.amountCents, f.receivedOn, f.periodEnd, f.note]);
    res.status(201).json({ fundingEvent: { id: row!.id } });
  } catch (e) { next(e); }
});

/** A funding event can be corrected until a plan is built on it. */
survivalRouter.patch('/funding/:id', validate({ params: idParam, body: fundingInput }), async (req, res, next) => {
  try {
    const f = req.body as FundingInput;
    await checkFunding(f);
    const { rows: [row] } = await query<{ id: string }>(
      `UPDATE funding_events SET source = $3, amount_cents = $4, received_on = $5, period_end = $6, note = $7
        WHERE id = $1 AND user_id = $2 AND NOT EXISTS (SELECT 1 FROM survival_plans p WHERE p.funding_event_id = funding_events.id)
        RETURNING id`, [req.params.id, uid(req), f.source, f.amountCents, f.receivedOn, f.periodEnd, f.note]);
    if (!row) throw notFound('Funding event');
    res.json({ fundingEvent: { id: row.id } });
  } catch (e) { next(e); }
});

async function checkFunding(f: FundingInput) {
  const today = nairobiDate();
  if (f.receivedOn > today) throw badRequest('The day you received the money cannot be in the future', [{ path: 'receivedOn', message: 'Cannot be in the future' }]);
  if (f.periodEnd <= today) throw badRequest('Choose a date after today', [{ path: 'periodEnd', message: 'Choose a date after today' }]);
  if (f.periodEnd > addDays(today, 366)) throw badRequest('A plan can cover at most a year', [{ path: 'periodEnd', message: 'At most a year from today' }]);
  const s = await getSettings();
  if (f.amountCents > s.transactions.maxEntryCents) {
    throw badRequest(`A single entry can be at most KSh ${(s.transactions.maxEntryCents / 100).toLocaleString('en-KE')}`, [{ path: 'amountCents', message: 'Too large' }]);
  }
}

// ===================================================================== plans
interface Calculated { result: Omit<PlanPreview, 'bufferPercent'>; bufferPercent: number; funding: FundingRow }
interface FundingRow { id: string; source: FundingSource; amount_cents: number; received_on: string; period_end: string; note: string }

async function calculate(db: PoolClient | typeof pool, userId: string, p: PlanInput): Promise<Calculated> {
  const { rows: [funding] } = await db.query<FundingRow>(
    'SELECT id, source, amount_cents, received_on, period_end, note FROM funding_events WHERE id = $1 AND user_id = $2', [p.fundingId, userId]);
  if (!funding) throw notFound('Funding event');
  const today = nairobiDate();
  if (funding.period_end < today) throw badRequest('This funding period has already ended');
  const startDate = funding.received_on > today ? funding.received_on : today;
  const endDate = funding.period_end;

  const catIds = [...new Set(p.essentials.map((e) => e.categoryId).filter((x): x is string => !!x))];
  if (catIds.length) {
    const { rowCount } = await db.query('SELECT 1 FROM categories WHERE is_active AND id = ANY($1::uuid[])', [catIds]);
    if (rowCount !== catIds.length) throw badRequest('One of the essential categories does not exist');
  }
  for (const e of p.essentials) {
    if (e.dueDate && (e.dueDate < startDate || e.dueDate > endDate)) throw badRequest(`The due date for "${e.name}" is outside the plan period`);
  }
  if (p.goalContributions.length) {
    const { rows: goals } = await db.query<{ id: string; name: string; target_cents: number; saved: number }>(
      `SELECT g.id, g.name, g.target_cents, COALESCE((SELECT sum(amount_cents) FROM goal_deposits d WHERE d.goal_id = g.id), 0) AS saved
         FROM savings_goals g WHERE g.user_id = $1 AND g.archived_at IS NULL AND g.id = ANY($2::uuid[])`,
      [userId, p.goalContributions.map((g) => g.goalId)]);
    if (goals.length !== p.goalContributions.length) throw notFound('Savings goal');
    for (const c of p.goalContributions) {
      const g = goals.find((x) => x.id === c.goalId)!;
      const still = Number(g.target_cents) - Number(g.saved);
      if (c.amountCents > still) throw badRequest(`"${g.name}" only needs KSh ${(Math.max(0, still) / 100).toLocaleString('en-KE')} more`);
    }
  }
  const { planning } = await getSettings();
  const result = buildPlan({
    fundingCents: Number(funding.amount_cents),
    essentialsCents: p.essentials.reduce((s, e) => s + e.amountCents, 0),
    goalsCents: p.goalContributions.reduce((s, g) => s + g.amountCents, 0),
    bufferPercent: planning.bufferPercent,
    startDate, endDate,
  });
  return { result, bufferPercent: planning.bufferPercent, funding };
}

survivalRouter.post('/plans/preview', validate({ body: planInput }), async (req, res, next) => {
  try {
    const { result, bufferPercent } = await calculate(pool, uid(req), req.body as PlanInput);
    const preview: PlanPreview = { ...result, bufferPercent };
    res.json({ preview });
  } catch (e) { next(e); }
});

survivalRouter.post('/plans', validate({ body: planInput }), async (req, res, next) => {
  try {
    const userId = uid(req);
    const p = req.body as PlanInput;
    await getSettings(); // load the settings before taking a connection for the transaction
    const planId = await inTransaction(async (client) => {
      // serialise plan creation per student
      await client.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [userId]);
      const { rowCount: active } = await client.query(`SELECT 1 FROM survival_plans WHERE user_id = $1 AND status = 'active'`, [userId]);
      if (active) throw conflict('You already have an active plan. End it from your profile before starting a new one.');
      const { rowCount: used } = await client.query('SELECT 1 FROM survival_plans WHERE funding_event_id = $1', [p.fundingId]);
      if (used) throw conflict('A plan has already been made from this money. Record the new money you received.');
      const { result, bufferPercent, funding } = await calculate(client, userId, p);
      const t = result.totals;
      const { rows: [plan] } = await client.query<{ id: string }>(
        `INSERT INTO survival_plans (user_id, funding_event_id, start_date, end_date, funding_cents, essentials_cents, buffer_cents,
                                     goals_cents, flexible_cents, daily_limit_cents, buffer_percent)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
        [userId, funding.id, result.startDate, result.endDate, t.fundingCents, t.essentialsCents, t.bufferCents, t.goalsCents,
         t.flexibleCents, result.dailyLimitCents, bufferPercent]);
      for (const [i, e] of p.essentials.entries()) {
        await client.query(
          'INSERT INTO plan_essentials (plan_id, name, amount_cents, category_id, due_date, sort_order) VALUES ($1,$2,$3,$4,$5,$6)',
          [plan!.id, e.name, e.amountCents, e.categoryId, e.dueDate, i]);
      }
      // money set aside for goals counts as saved straight away
      for (const c of p.goalContributions) {
        await client.query(`INSERT INTO goal_deposits (goal_id, amount_cents, source, plan_id) VALUES ($1, $2, 'plan', $3)`, [c.goalId, c.amountCents, plan!.id]);
      }
      // the money received is recorded once, as income, so balances and reports include it
      const today = nairobiDate();
      await client.query(
        `INSERT INTO transactions (user_id, type, amount_cents, category_id, tag, note, occurred_at, source)
         VALUES ($1, 'income', $2, NULL, $3, $4,
                 CASE WHEN $5::date < $6::date THEN ($5::date + time '12:00') AT TIME ZONE 'Africa/Nairobi' ELSE now() END, 'manual')`,
        [userId, Number(funding.amount_cents), INCOME_TAG[funding.source], `${FUNDING_LABELS[funding.source]} for survival plan`.slice(0, 140),
         funding.received_on, today]);
      return plan!.id;
    });
    // the plan is loaded after the connection used for creating it has been returned to the pool
    res.status(201).json({ plan: await loadPlan(userId, planId) });
  } catch (e) {
    next(e);
  }
});

survivalRouter.get('/plans/current', async (req, res, next) => {
  try {
    const { rows: [p] } = await query<{ id: string }>(`SELECT id FROM survival_plans WHERE user_id = $1 AND status = 'active'`, [uid(req)]);
    const plan = p ? await loadPlan(uid(req), p.id) : null;
    if (plan?.status_) await refreshAlerts(uid(req), plan);
    res.set('Cache-Control', 'no-store').json({ plan });
  } catch (e) { next(e); }
});

survivalRouter.post('/plans/:id/close', validate({ params: idParam }), async (req, res, next) => {
  try {
    const { rows: [row] } = await query<{ id: string }>(
      `UPDATE survival_plans SET status = CASE WHEN end_date < $3::date THEN 'completed' ELSE 'abandoned' END, closed_at = now()
        WHERE id = $1 AND user_id = $2 AND status = 'active' RETURNING id`, [req.params.id, uid(req), nairobiDate()]);
    if (!row) throw notFound('Active plan');
    res.json({ plan: await loadPlan(uid(req), row.id) });
  } catch (e) { next(e); }
});

survivalRouter.patch('/plans/:id/essentials/:essentialId',
  validate({ params: z.object({ id: z.string().uuid(), essentialId: z.string().uuid() }).strict(), body: essentialPaidInput }),
  async (req, res, next) => {
    try {
      const { isPaid } = req.body as { isPaid: boolean };
      const { rowCount } = await query(
        `UPDATE plan_essentials e SET is_paid = $4, paid_at = CASE WHEN $4 THEN now() ELSE NULL END
           FROM survival_plans p
          WHERE e.id = $3 AND e.plan_id = p.id AND p.id = $1 AND p.user_id = $2`,
        [req.params.id, uid(req), req.params.essentialId, isPaid]);
      if (!rowCount) throw notFound('Essential');
      res.json({ plan: await loadPlan(uid(req), req.params.id as string) });
    } catch (e) { next(e); }
  });

/** Reads a plan the student owns, with its live position when active. */
export async function loadPlan(userId: string, planId: string): Promise<SurvivalPlan> {
  const { rows: [p] } = await query<{
    id: string; status: SurvivalPlan['status']; start_date: string; end_date: string; funding_cents: number; essentials_cents: number;
    buffer_cents: number; goals_cents: number; flexible_cents: number; daily_limit_cents: number; buffer_percent: number;
    source: FundingSource; received_on: string; note: string;
  }>(
    `SELECT p.*, f.source, f.received_on, f.note FROM survival_plans p JOIN funding_events f ON f.id = p.funding_event_id
      WHERE p.id = $1 AND p.user_id = $2`, [planId, userId]);
  if (!p) throw notFound('Plan');
  const { rows: ess } = await query<{ id: string; name: string; amount_cents: number; category_id: string | null; due_date: string | null; is_paid: boolean }>(
    'SELECT id, name, amount_cents, category_id, due_date, is_paid FROM plan_essentials WHERE plan_id = $1 ORDER BY sort_order, name', [p.id]);
  const plan: SurvivalPlan = {
    id: p.id,
    status: p.status,
    startDate: p.start_date,
    endDate: p.end_date,
    planningDays: Math.round((Date.parse(p.end_date) - Date.parse(p.start_date)) / 86_400_000) + 1,
    bufferPercent: p.buffer_percent,
    totals: {
      fundingCents: Number(p.funding_cents), essentialsCents: Number(p.essentials_cents), bufferCents: Number(p.buffer_cents),
      goalsCents: Number(p.goals_cents), flexibleCents: Number(p.flexible_cents),
    },
    dailyLimitCents: Number(p.daily_limit_cents),
    funding: { source: p.source, receivedOn: p.received_on, note: p.note },
    essentials: ess.map((e) => ({ id: e.id, name: e.name, amountCents: Number(e.amount_cents), categoryId: e.category_id, dueDate: e.due_date, isPaid: e.is_paid })),
    status_: null,
  };
  if (p.status !== 'active') return plan;

  const [daily, byCat, s] = await Promise.all([
    query<{ day: string; category_id: string | null; spent: number }>(
      `SELECT ${dayOf('occurred_at')} AS day, category_id, sum(amount_cents) AS spent FROM transactions
        WHERE user_id = $1 AND type = 'expense' AND status = 'successful' AND ${inPeriod('occurred_at', '$2', '$3')}
        GROUP BY 1, 2`, [userId, p.start_date, p.end_date]),
    query<{ category_id: string | null; name: string | null; spent: number }>(
      `SELECT t.category_id, c.name, sum(t.amount_cents) AS spent FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
        WHERE t.user_id = $1 AND t.type = 'expense' AND t.status = 'successful' AND ${inPeriod('t.occurred_at', '$2', '$3')}
        GROUP BY 1, 2 ORDER BY 3 DESC`, [userId, p.start_date, p.end_date]),
    getSettings(),
  ]);
  const status = planStatus({
    startDate: p.start_date, endDate: p.end_date, flexibleCents: plan.totals.flexibleCents, dailyLimitCents: plan.dailyLimitCents,
    expenses: flexibleSpending(daily.rows.map((r) => ({ day: r.day, categoryId: r.category_id, amountCents: Number(r.spent) })), plan.essentials),
    today: nairobiDate(),
    thresholds: { overspendWarningPercent: s.planning.overspendWarningPercent, criticalRunwayDays: s.planning.criticalRunwayDays },
  });
  plan.status_ = {
    ...status,
    byCategory: byCat.rows.map((r) => ({ categoryId: r.category_id, name: r.name ?? 'Uncategorised', spentCents: Number(r.spent) })),
  };
  return plan;
}

/**
 * Spending in a category the student protected as an essential (rent, food basics, a loan
 * repayment) is paid from that protected money first, so it is not counted twice. Only what goes
 * beyond the protected amount, and spending in other categories, uses flexible money.
 */
export function flexibleSpending(rows: { day: string; categoryId: string | null; amountCents: number }[], essentials: { categoryId: string | null; amountCents: number }[]) {
  const protectedLeft = new Map<string, number>();
  for (const e of essentials) if (e.categoryId) protectedLeft.set(e.categoryId, (protectedLeft.get(e.categoryId) ?? 0) + e.amountCents);
  const byDay = new Map<string, number>();
  for (const r of [...rows].sort((a, b) => a.day.localeCompare(b.day))) {
    let amount = r.amountCents;
    const left = r.categoryId ? protectedLeft.get(r.categoryId) ?? 0 : 0;
    if (left > 0) { const used = Math.min(left, amount); protectedLeft.set(r.categoryId!, left - used); amount -= used; }
    if (amount > 0) byDay.set(r.day, (byDay.get(r.day) ?? 0) + amount);
  }
  return [...byDay].map(([day, amountCents]) => ({ day, amountCents }));
}

/** One alert of each kind per plan per Nairobi day, so students are warned but not spammed. */
export async function refreshAlerts(userId: string, plan: SurvivalPlan) {
  const st = plan.status_;
  if (!st || st.ended) return;
  const { planning } = await getSettings();
  const kes = (c: number) => `KSh ${Math.round(c / 100).toLocaleString('en-KE')}`;
  const raise = (type: AlertType, severity: Severity, message: string) =>
    raiseAlert(userId, { type, severity, message, planId: plan.id, day: st.today });

  if (st.level === 'CRITICAL') {
    await raise('RUNWAY_SHORT', 'CRITICAL', st.remainingFlexibleCents <= 0
      ? 'You have used all of your flexible money for this period. Only essentials and your emergency buffer are left. Support options are in the Support tab.'
      : `At your current spending, your money will run out in about ${st.runwayDays} day(s), but your plan has ${st.daysLeft} days left. Try to keep to about ${kes(Math.floor(st.remainingFlexibleCents / Math.max(1, st.daysLeft)))} a day from now.`);
    await raise('SUPPORT_SUGGESTION', 'INFO', 'Money is running low. Food support and financial aid offices may be able to help: see the Support tab.');
  }
  const week = st.envelopes.find((e) => e.weekNo === st.currentWeek);
  if (week && week.spentCents > week.allocatedCents) {
    await raise('OVERSPEND', 'WARNING', `You have gone over this week's envelope by ${kes(week.spentCents - week.allocatedCents)}. Your daily limit for the rest of the plan has been lowered.`);
  } else if (week && st.weekPercentUsed >= planning.overspendWarningPercent) {
    await raise('OVERSPEND', 'INFO', `You have used ${st.weekPercentUsed}% of this week's envelope (${kes(week.spentCents)} of ${kes(week.allocatedCents)}).`);
  }
  const soon = addDays(st.today, planning.essentialDueDays);
  const due = plan.essentials.filter((e) => !e.isPaid && e.dueDate && e.dueDate >= st.today && e.dueDate <= soon);
  if (due.length) {
    const list = due.map((e) => `${e.name} (${kes(e.amountCents)}, due ${new Date(`${e.dueDate}T12:00:00Z`).toLocaleDateString('en-KE', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })})`).join(', ');
    await raise('ESSENTIAL_DUE', 'INFO', `Coming up: ${list}.`);
  }
}

/** Called after an expense is added or removed: the student's position and alerts move straight away. */
export async function afterSpendingChange(userId: string) {
  const { rows: [p] } = await query<{ id: string }>(`SELECT id FROM survival_plans WHERE user_id = $1 AND status = 'active'`, [userId]);
  if (!p) return null;
  const plan = await loadPlan(userId, p.id);
  await refreshAlerts(userId, plan);
  return plan.status_ ? { safeToSpendCents: plan.status_.safeToSpendCents, leftTodayCents: plan.status_.leftTodayCents } : null;
}

// ===================================================================== expenses
survivalRouter.get('/expenses', validate({ query: expenseListQuery }), async (req, res, next) => {
  try {
    const { page, pageSize, from } = req.query as unknown as { page: number; pageSize: number; from?: string };
    const params: unknown[] = [uid(req)];
    let where = `t.user_id = $1 AND t.status = 'successful'`;
    if (from) { params.push(from); where += ` AND t.occurred_at >= ($2::date::timestamp AT TIME ZONE 'Africa/Nairobi')`; }
    const { rows: [c] } = await query<{ n: number }>(`SELECT count(*)::int AS n FROM transactions t WHERE ${where}`, params);
    params.push(pageSize, (page - 1) * pageSize);
    const { rows } = await query<{ id: string; reference: string; type: 'income' | 'expense'; amount_cents: number; note: string; tag: string;
      category_id: string | null; category_name: string | null; occurred_at: string; source: string; mpesa_code: string | null }>(
      `SELECT t.id, t.reference, t.type, t.amount_cents, t.note, t.tag, t.category_id, c.name AS category_name, t.occurred_at, t.source, t.mpesa_code
         FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
        WHERE ${where} ORDER BY t.occurred_at DESC, t.created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
    const items: ExpenseRow[] = rows.map((r) => ({
      id: r.id, reference: r.reference, type: r.type, amountCents: Number(r.amount_cents), note: r.note, tag: r.tag,
      category: r.category_id ? { id: r.category_id, name: r.category_name ?? '' } : null,
      occurredAt: r.occurred_at, source: r.source, mpesaCode: r.mpesa_code,
    }));
    res.set('Cache-Control', 'no-store').json({ items, total: c!.n, page, pageSize });
  } catch (e) { next(e); }
});

/**
 * A student removes an entry they made by mistake. Records are never deleted: this is a
 * reversal by the student, kept in the history and visible to staff. Limited to the last 30 days.
 */
survivalRouter.post('/transactions/:id/remove', validate({ params: idParam, body: removeEntryInput }), async (req, res, next) => {
  try {
    const { reason } = req.body as { reason: string };
    const { rows: [row] } = await query<{ id: string; reference: string }>(
      `UPDATE transactions SET status = 'reversed', reversed_by = $2, reversal_reason = $3
        WHERE id = $1 AND user_id = $2 AND status = 'successful' AND source <> 'provider'
          AND occurred_at > now() - interval '30 days'
        RETURNING id, reference`, [req.params.id, uid(req), reason ? `Removed by the student: ${reason}` : 'Removed by the student']);
    if (!row) throw notFound('Entry (only your own entries from the last 30 days can be removed)');
    await audit(req, 'transaction.remove_own', { type: 'transaction', id: row.id }, { reference: row.reference });
    res.json({ removed: row.id, plan: await afterSpendingChange(uid(req)) });
  } catch (e) { next(e); }
});

// ===================================================================== goals
const GOAL_SQL = `SELECT g.id, g.name, g.target_cents, g.deadline,
                         COALESCE((SELECT sum(amount_cents) FROM goal_deposits d WHERE d.goal_id = g.id), 0) AS saved
                    FROM savings_goals g`;
type GoalRow = { id: string; name: string; target_cents: number; deadline: string | null; saved: number };
const toGoal = (g: GoalRow): Goal => {
  const target = Number(g.target_cents); const saved = Number(g.saved);
  return { id: g.id, name: g.name, targetCents: target, savedCents: saved, deadline: g.deadline, percent: Math.min(100, Math.round((saved / target) * 100)) };
};

survivalRouter.get('/goals', async (req, res, next) => {
  try {
    const { rows } = await query<GoalRow>(`${GOAL_SQL} WHERE g.user_id = $1 AND g.archived_at IS NULL ORDER BY g.created_at`, [uid(req)]);
    res.json({ goals: rows.map(toGoal) });
  } catch (e) { next(e); }
});

survivalRouter.post('/goals', validate({ body: goalInput }), async (req, res, next) => {
  try {
    const g = req.body as { name: string; targetCents: number; deadline: string | null };
    if (g.deadline && g.deadline <= nairobiDate()) throw badRequest('Choose a target date after today', [{ path: 'deadline', message: 'Choose a date after today' }]);
    const { rows: [n] } = await query<{ n: number }>('SELECT count(*)::int AS n FROM savings_goals WHERE user_id = $1 AND archived_at IS NULL', [uid(req)]);
    if (n!.n >= 20) throw badRequest('You can have up to 20 goals at a time');
    const { rows: [row] } = await query<{ id: string }>(
      'INSERT INTO savings_goals (user_id, name, target_cents, deadline) VALUES ($1, $2, $3, $4) RETURNING id', [uid(req), g.name, g.targetCents, g.deadline]);
    const { rows: [goal] } = await query<GoalRow>(`${GOAL_SQL} WHERE g.id = $1`, [row!.id]);
    res.status(201).json({ goal: toGoal(goal!) });
  } catch (e) { next(e); }
});

survivalRouter.post('/goals/:id/deposits', validate({ params: idParam, body: depositInput }), async (req, res, next) => {
  try {
    const { amountCents } = req.body as { amountCents: number };
    const { rows: [goal] } = await query<GoalRow>(`${GOAL_SQL} WHERE g.id = $1 AND g.user_id = $2 AND g.archived_at IS NULL`, [req.params.id, uid(req)]);
    if (!goal) throw notFound('Savings goal');
    const still = Number(goal.target_cents) - Number(goal.saved);
    if (amountCents > still) throw badRequest(still <= 0 ? 'This goal is already reached' : `This goal only needs KSh ${(still / 100).toLocaleString('en-KE')} more`);
    await query('INSERT INTO goal_deposits (goal_id, amount_cents) VALUES ($1, $2)', [goal.id, amountCents]);
    const { rows: [after] } = await query<GoalRow>(`${GOAL_SQL} WHERE g.id = $1`, [goal.id]);
    res.status(201).json({ goal: toGoal(after!) });
  } catch (e) { next(e); }
});

/** Removing a goal archives it: the money saved stays on record. */
survivalRouter.delete('/goals/:id', validate({ params: idParam }), async (req, res, next) => {
  try {
    const { rowCount } = await query('UPDATE savings_goals SET archived_at = now() WHERE id = $1 AND user_id = $2 AND archived_at IS NULL', [req.params.id, uid(req)]);
    if (!rowCount) throw notFound('Savings goal');
    res.status(204).end();
  } catch (e) { next(e); }
});

// ===================================================================== alerts
survivalRouter.get('/alerts', validate({ query: z.object({ unread: z.enum(['true', 'false']).optional() }).strict() }), async (req, res, next) => {
  try {
    const onlyUnread = req.query.unread === 'true';
    const { rows } = await query<{ id: string; type: StudentAlert['type']; severity: StudentAlert['severity']; message: string; is_read: boolean; created_at: string }>(
      `SELECT id, type, severity, message, is_read, created_at FROM student_alerts
        WHERE user_id = $1 ${onlyUnread ? 'AND NOT is_read' : ''} ORDER BY created_at DESC LIMIT 50`, [uid(req)]);
    const { rows: [c] } = await query<{ n: number }>('SELECT count(*)::int AS n FROM student_alerts WHERE user_id = $1 AND NOT is_read', [uid(req)]);
    const alerts: StudentAlert[] = rows.map((r) => ({ id: r.id, type: r.type, severity: r.severity, message: r.message, isRead: r.is_read, createdAt: r.created_at }));
    res.set('Cache-Control', 'no-store').json({ alerts, unreadCount: c!.n });
  } catch (e) { next(e); }
});

survivalRouter.patch('/alerts/:id/read', validate({ params: idParam }), async (req, res, next) => {
  try {
    const { rowCount } = await query('UPDATE student_alerts SET is_read = true WHERE id = $1 AND user_id = $2', [req.params.id, uid(req)]);
    if (!rowCount) throw notFound('Alert');
    res.status(204).end();
  } catch (e) { next(e); }
});

survivalRouter.post('/alerts/read-all', async (req, res, next) => {
  try {
    const { rowCount } = await query('UPDATE student_alerts SET is_read = true WHERE user_id = $1 AND NOT is_read', [uid(req)]);
    res.json({ marked: rowCount });
  } catch (e) { next(e); }
});

// ===================================================================== support directory
survivalRouter.get('/resources',
  validate({ query: z.object({ type: z.enum(RESOURCE_TYPES).optional(), q: z.string().trim().max(80).optional() }).strict() }),
  async (req, res, next) => {
    try {
      const { type, q } = req.query as { type?: string; q?: string };
      const params: unknown[] = [];
      let where = 'is_active';
      if (type) { params.push(type); where += ` AND type = $${params.length}`; }
      if (q) {
        params.push(`%${q.replace(/[\\%_]/g, (ch) => '\\' + ch)}%`);
        where += ` AND (name ILIKE $${params.length} OR institution ILIKE $${params.length})`;
      }
      const { rows } = await query<SupportResource>(
        `SELECT id, name, type, institution, contact, latitude::float8 AS latitude, longitude::float8 AS longitude
           FROM support_resources WHERE ${where} ORDER BY type, name`, params);
      res.json({ resources: rows });
    } catch (e) { next(e); }
  });

// ===================================================================== profile
survivalRouter.get('/profile', async (req, res, next) => {
  try {
    const { rows: [u] } = await query<{ full_name: string; email: string; phone: string | null; university: string | null; created_at: string }>(
      'SELECT full_name, email, phone, university, created_at FROM users WHERE id = $1', [uid(req)]);
    res.set('Cache-Control', 'no-store').json({ profile: { fullName: u!.full_name, email: u!.email, phone: u!.phone, university: u!.university, createdAt: u!.created_at } });
  } catch (e) { next(e); }
});

survivalRouter.patch('/profile', validate({ body: profileInput }), async (req, res, next) => {
  try {
    const p = req.body as { fullName?: string; university?: string | null; phone?: string | null };
    const map = { fullName: 'full_name', university: 'university', phone: 'phone' } as const;
    const sets: string[] = []; const vals: unknown[] = [uid(req)];
    for (const [k, col] of Object.entries(map)) {
      if (k in p) { vals.push(p[k as keyof typeof p]); sets.push(`${col} = $${vals.length}`); }
    }
    if (!sets.length) throw badRequest('Nothing to update');
    const { rows: [u] } = await query<{ full_name: string; email: string; phone: string | null; university: string | null; created_at: string }>(
      `UPDATE users SET ${sets.join(', ')} WHERE id = $1 RETURNING full_name, email, phone, university, created_at`, vals);
    res.json({ profile: { fullName: u!.full_name, email: u!.email, phone: u!.phone, university: u!.university, createdAt: u!.created_at } });
  } catch (e) { next(e); }
});
