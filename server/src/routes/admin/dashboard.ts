import { Router } from 'express';
import { query } from '../../db/pool.js';
import { periodOf, periodsBetween, resolveRange } from '../../lib/range.js';
import { dayEnd, dayStart, nairobiDate } from '../../lib/time.js';
import { TXN_COLS, TXN_FROM } from '../../lib/txnFilters.js';
import { requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import {
  analyticsQuery, rangeQuery,
  type AnalyticsResponse, type DashboardResponse, type StaffTransactionRow,
} from '../../../../shared/admin.js';

/** Dashboard and analytics. Every figure is computed from database rows at request time. */
export const dashboardRouter = Router();

const iso = (d: Date | string) => (typeof d === 'string' ? d : d.toISOString().slice(0, 10));

/** Registrations per period (students only), with zero-filled gaps. */
async function registrationSeries(from: string, to: string, interval: string) {
  const { rows } = await query<{ period: Date; count: number }>(
    `WITH p AS (${periodsBetween('$1', '$2', '$3')})
     SELECT p.period, coalesce(x.n, 0)::int AS count FROM p LEFT JOIN (
       SELECT ${periodOf('created_at', '$3')} AS period, count(*) AS n FROM users
        WHERE role = 'student' AND created_at >= ${dayStart('$1')} AND created_at < ${dayEnd('$2')} GROUP BY 1
     ) x USING (period) ORDER BY 1`, [from, to, interval]);
  return rows.map((r) => ({ period: iso(r.period), count: r.count }));
}

/** Volume (successful only) and status counts per period. */
async function transactionSeries(from: string, to: string, interval: string, categoryId?: string) {
  const { rows } = await query<{
    period: Date; income: number; expense: number; count: number; successful: number; failed: number; pending: number; reversed: number;
  }>(
    `WITH p AS (${periodsBetween('$1', '$2', '$3')})
     SELECT p.period, coalesce(x.income, 0) AS income, coalesce(x.expense, 0) AS expense, coalesce(x.count, 0)::int AS count,
            coalesce(x.successful, 0)::int AS successful, coalesce(x.failed, 0)::int AS failed,
            coalesce(x.pending, 0)::int AS pending, coalesce(x.reversed, 0)::int AS reversed
       FROM p LEFT JOIN (
         SELECT ${periodOf('occurred_at', '$3')} AS period,
                sum(amount_cents) FILTER (WHERE status = 'successful' AND type = 'income') AS income,
                sum(amount_cents) FILTER (WHERE status = 'successful' AND type = 'expense') AS expense,
                count(*) AS count,
                count(*) FILTER (WHERE status = 'successful') AS successful,
                count(*) FILTER (WHERE status = 'failed') AS failed,
                count(*) FILTER (WHERE status = 'pending') AS pending,
                count(*) FILTER (WHERE status = 'reversed') AS reversed
           FROM transactions
          WHERE occurred_at >= ${dayStart('$1')} AND occurred_at < ${dayEnd('$2')}
            AND ($4::uuid IS NULL OR category_id = $4::uuid)
          GROUP BY 1
       ) x USING (period) ORDER BY 1`, [from, to, interval, categoryId ?? null]);
  return rows.map((r) => ({
    period: iso(r.period), incomeCents: Number(r.income), expenseCents: Number(r.expense), count: r.count,
    successful: r.successful, failed: r.failed, pending: r.pending, reversed: r.reversed,
  }));
}
export { registrationSeries, transactionSeries };

const pickInterval = (from: string, to: string) => {
  const days = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
  return days <= 62 ? 'day' : days <= 370 ? 'week' : 'month';
};

dashboardRouter.get('/dashboard', requirePermission('dashboard.view'), validate({ query: rangeQuery }), async (req, res, next) => {
  try {
    const { from, to } = resolveRange(req.query as { from?: string; to?: string });
    const interval = pickInterval(from, to);
    const today = nairobiDate();
    const [users, activity, txns, regs, series, tickets, recent] = await Promise.all([
      query<{ total: number; active30d: number; new_in_range: number; suspended: number; flagged: number }>(
        `SELECT count(*)::int AS total,
                count(*) FILTER (WHERE id IN (SELECT user_id FROM user_activity_days WHERE day > $3::date - 30))::int AS active30d,
                count(*) FILTER (WHERE created_at >= ${dayStart('$1')} AND created_at < ${dayEnd('$2')})::int AS new_in_range,
                count(*) FILTER (WHERE status = 'suspended')::int AS suspended,
                count(*) FILTER (WHERE flagged_at IS NOT NULL)::int AS flagged
           FROM users WHERE role = 'student'`, [from, to, today]),
      query<{ today: number; d7: number; d30: number }>(
        `SELECT count(DISTINCT a.user_id) FILTER (WHERE a.day = $1::date)::int AS today,
                count(DISTINCT a.user_id) FILTER (WHERE a.day > $1::date - 7)::int AS d7,
                count(DISTINCT a.user_id)::int AS d30
           FROM user_activity_days a JOIN users u ON u.id = a.user_id AND u.role = 'student'
          WHERE a.day > $1::date - 30`, [today]),
      query<{ total: number; successful: number; pending: number; failed: number; reversed: number; income: number; expense: number }>(
        `SELECT count(*)::int AS total,
                count(*) FILTER (WHERE status = 'successful')::int AS successful,
                count(*) FILTER (WHERE status = 'pending')::int AS pending,
                count(*) FILTER (WHERE status = 'failed')::int AS failed,
                count(*) FILTER (WHERE status = 'reversed')::int AS reversed,
                coalesce(sum(amount_cents) FILTER (WHERE status = 'successful' AND type = 'income'), 0) AS income,
                coalesce(sum(amount_cents) FILTER (WHERE status = 'successful' AND type = 'expense'), 0) AS expense
           FROM transactions WHERE occurred_at >= ${dayStart('$1')} AND occurred_at < ${dayEnd('$2')}`, [from, to]),
      registrationSeries(from, to, interval),
      transactionSeries(from, to, interval),
      query<{ n: number }>(`SELECT count(*)::int AS n FROM support_tickets WHERE status IN ('open', 'in_progress', 'waiting_on_student')`),
      query<StaffTransactionRow>(`SELECT ${TXN_COLS} FROM ${TXN_FROM} ORDER BY t.created_at DESC LIMIT 8`),
    ]);
    const t = txns.rows[0]!;
    const body: DashboardResponse = {
      range: { from, to },
      users: {
        total: users.rows[0]!.total, active30d: users.rows[0]!.active30d, newInRange: users.rows[0]!.new_in_range,
        suspended: users.rows[0]!.suspended, flagged: users.rows[0]!.flagged,
      },
      activity: { today: activity.rows[0]!.today, last7d: activity.rows[0]!.d7, last30d: activity.rows[0]!.d30 },
      transactions: {
        total: t.total, successful: t.successful, pending: t.pending, failed: t.failed, reversed: t.reversed,
        incomeCents: Number(t.income), expenseCents: Number(t.expense), volumeCents: Number(t.income) + Number(t.expense),
      },
      registrations: regs,
      volume: series.map(({ period, incomeCents, expenseCents, count }) => ({ period, incomeCents, expenseCents, count })),
      statusSeries: series.map(({ period, successful, failed, pending, reversed }) => ({ period, successful, failed, pending, reversed })),
      openTickets: tickets.rows[0]!.n,
      recentTransactions: recent.rows,
    };
    res.json(body);
  } catch (e) { next(e); }
});

dashboardRouter.get('/analytics', requirePermission('analytics.view'), validate({ query: analyticsQuery }), async (req, res, next) => {
  try {
    const q = req.query as { from?: string; to?: string; interval: 'day' | 'week' | 'month' };
    const { from, to } = resolveRange(q, q.interval === 'month' ? 365 : q.interval === 'week' ? 182 : 30);
    const [regs, active, series, cats, sources, tags, planners] = await Promise.all([
      registrationSeries(from, to, q.interval),
      query<{ period: Date; count: number }>(
        `WITH p AS (${periodsBetween('$1', '$2', '$3')})
         SELECT p.period, coalesce(x.n, 0)::int AS count FROM p LEFT JOIN (
           SELECT date_trunc($3, a.day)::date AS period, count(DISTINCT a.user_id) AS n
             FROM user_activity_days a JOIN users u ON u.id = a.user_id AND u.role = 'student'
            WHERE a.day BETWEEN $1::date AND $2::date GROUP BY 1
         ) x USING (period) ORDER BY 1`, [from, to, q.interval]),
      transactionSeries(from, to, q.interval),
      query<{ categoryId: string | null; name: string; count: number; amountCents: number }>(
        `SELECT t.category_id AS "categoryId", coalesce(c.name, 'Income') AS name, count(*)::int AS count, sum(t.amount_cents) AS "amountCents"
           FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
          WHERE t.status = 'successful' AND t.occurred_at >= ${dayStart('$1')} AND t.occurred_at < ${dayEnd('$2')}
          GROUP BY 1, 2 ORDER BY 4 DESC`, [from, to]),
      query<{ source: 'manual' | 'mpesa_sms' | 'provider'; count: number; amountCents: number }>(
        `SELECT source, count(*)::int AS count, sum(amount_cents) AS "amountCents" FROM transactions
          WHERE status = 'successful' AND occurred_at >= ${dayStart('$1')} AND occurred_at < ${dayEnd('$2')} GROUP BY 1 ORDER BY 2 DESC`, [from, to]),
      query<{ tag: string; count: number; amountCents: number }>(
        `SELECT tag, count(*)::int AS count, sum(amount_cents) AS "amountCents" FROM transactions
          WHERE status = 'successful' AND type = 'income' AND occurred_at >= ${dayStart('$1')} AND occurred_at < ${dayEnd('$2')}
          GROUP BY 1 ORDER BY 3 DESC`, [from, to]),
      query<{ with_plan: number; active: number }>(
        `SELECT (SELECT count(DISTINCT user_id)::int FROM budget_allocations WHERE amount_cents > 0
                   AND month BETWEEN to_char($1::date, 'YYYY-MM') AND to_char($2::date, 'YYYY-MM')) AS with_plan,
                (SELECT count(*)::int FROM users WHERE role = 'student' AND status = 'active') AS active`, [from, to]),
    ]);
    const body: AnalyticsResponse = {
      range: { from, to },
      interval: q.interval,
      registrations: regs,
      activeUsers: active.rows.map((r) => ({ period: iso(r.period), count: r.count })),
      volume: series.map(({ period, incomeCents, expenseCents, count }) => ({ period, incomeCents, expenseCents, count })),
      statusSeries: series.map(({ period, successful, failed, pending, reversed }) => ({ period, successful, failed, pending, reversed })),
      categories: cats.rows.map((r) => ({ ...r, amountCents: Number(r.amountCents) })),
      sources: sources.rows.map((r) => ({ ...r, amountCents: Number(r.amountCents) })),
      tags: tags.rows.map((r) => ({ ...r, amountCents: Number(r.amountCents) })),
      planners: { withPlan: planners.rows[0]!.with_plan, activeStudents: planners.rows[0]!.active },
    };
    res.json(body);
  } catch (e) { next(e); }
});
