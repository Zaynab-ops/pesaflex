import { darajaMode } from '../../lib/daraja.js';
import { Router } from 'express';
import { query } from '../../db/pool.js';
import { audit } from '../../lib/audit.js';
import { kesValue, toCsv } from '../../lib/csv.js';
import { resolveRange } from '../../lib/range.js';
import { dayEnd, dayStart } from '../../lib/time.js';
import { TXN_COLS, TXN_FROM } from '../../lib/txnFilters.js';
import { requirePermission } from '../../middleware/auth.js';
import { exportLimiter } from '../../middleware/security.js';
import { validate } from '../../middleware/validate.js';
import { transactionSeries } from './dashboard.js';
import { reportExportQuery, reportQuery, type ReportResponse, type StaffTransactionRow } from '../../../../shared/admin.js';

/**
 * Financial reports. Four different numbers are kept apart on purpose:
 *  - recorded volume: what students logged (income and expenses), successful records only
 *  - money moved: payments PesaFlex itself processed; zero until a payment provider is connected
 *  - platform revenue: PesaFlex charges no fees, so there is none to report
 *  - student net balances: the sum of students' self-reported income minus expenses; PesaFlex holds no funds
 */
export const reportsRouter = Router();

type Q = { from?: string; to?: string; granularity: 'day' | 'week' | 'month'; categoryId?: string };

async function buildReport(q: Q): Promise<ReportResponse> {
  const { from, to } = resolveRange(q, q.granularity === 'month' ? 365 : q.granularity === 'week' ? 90 : 30);
  const cat = q.categoryId ?? null;
  const inRange = `t.occurred_at >= ${dayStart('$1')} AND t.occurred_at < ${dayEnd('$2')} AND ($3::uuid IS NULL OR t.category_id = $3::uuid)`;
  const [summary, periods, failed, students, categories, balances] = await Promise.all([
    query<{ count: number; income: number; expense: number; successful: number; pending: number; failed: number; reversed: number; moved: number; students: number }>(
      `SELECT count(*)::int AS count,
              coalesce(sum(amount_cents) FILTER (WHERE status = 'successful' AND type = 'income'), 0) AS income,
              coalesce(sum(amount_cents) FILTER (WHERE status = 'successful' AND type = 'expense'), 0) AS expense,
              count(*) FILTER (WHERE status = 'successful')::int AS successful,
              count(*) FILTER (WHERE status = 'pending')::int AS pending,
              count(*) FILTER (WHERE status = 'failed')::int AS failed,
              count(*) FILTER (WHERE status = 'reversed')::int AS reversed,
              coalesce(sum(amount_cents) FILTER (WHERE status = 'successful' AND source = 'provider'
                AND NOT EXISTS (SELECT 1 FROM payment_requests p WHERE p.transaction_id = t.id AND p.simulated)), 0) AS moved,
              count(DISTINCT user_id)::int AS students
         FROM transactions t WHERE ${inRange}`, [from, to, cat]),
    transactionSeries(from, to, q.granularity, q.categoryId),
    query<StaffTransactionRow>(
      `SELECT ${TXN_COLS} FROM ${TXN_FROM} WHERE t.status IN ('failed', 'pending') AND ${inRange} ORDER BY t.occurred_at DESC LIMIT 200`,
      [from, to, cat]),
    query<{ userId: string; fullName: string; email: string; count: number; incomeCents: number; expenseCents: number; lastAt: string }>(
      `SELECT u.id AS "userId", u.full_name AS "fullName", u.email, count(*)::int AS count,
              coalesce(sum(t.amount_cents) FILTER (WHERE t.status = 'successful' AND t.type = 'income'), 0) AS "incomeCents",
              coalesce(sum(t.amount_cents) FILTER (WHERE t.status = 'successful' AND t.type = 'expense'), 0) AS "expenseCents",
              max(t.occurred_at) AS "lastAt"
         FROM transactions t JOIN users u ON u.id = t.user_id
        WHERE ${inRange} GROUP BY u.id ORDER BY count(*) DESC, u.id LIMIT 100`, [from, to, cat]),
    query<{ categoryId: string | null; name: string; count: number; amountCents: number }>(
      `SELECT t.category_id AS "categoryId", coalesce(c.name, 'Income') AS name, count(*)::int AS count, sum(t.amount_cents) AS "amountCents"
         FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
        WHERE t.status = 'successful' AND ${inRange} GROUP BY 1, 2 ORDER BY 4 DESC`, [from, to, cat]),
    query<{ net: number }>(
      `SELECT coalesce(sum(CASE WHEN type = 'income' THEN amount_cents ELSE -amount_cents END), 0) AS net
         FROM transactions WHERE status = 'successful'`),
  ]);
  const s = summary.rows[0]!;
  const settled = s.successful + s.failed;
  return {
    range: { from, to },
    granularity: q.granularity,
    categoryId: cat,
    summary: {
      recorded: { count: s.count, incomeCents: Number(s.income), expenseCents: Number(s.expense), volumeCents: Number(s.income) + Number(s.expense) },
      statuses: { successful: s.successful, pending: s.pending, failed: s.failed, reversed: s.reversed },
      successRate: settled > 0 ? s.successful / settled : null,
      moneyMovedCents: Number(s.moved),
      studentNetBalancesCents: Number(balances.rows[0]!.net),
      studentsWithActivity: s.students,
      paymentProviderConnected: ['sandbox', 'production'].includes(darajaMode()),
      mpesaMode: darajaMode(),
    },
    periods: periods.map((p) => {
      const settledP = p.successful + p.failed;
      return { ...p, successRate: settledP > 0 ? p.successful / settledP : null };
    }),
    failed: failed.rows,
    students: students.rows.map((r) => ({ ...r, incomeCents: Number(r.incomeCents), expenseCents: Number(r.expenseCents) })),
    categories: categories.rows.map((r) => ({ ...r, amountCents: Number(r.amountCents) })),
  };
}

reportsRouter.get('/', requirePermission('reports.view'), validate({ query: reportQuery }), async (req, res, next) => {
  try {
    res.json(await buildReport(req.query as unknown as Q));
  } catch (e) { next(e); }
});

reportsRouter.get('/export.csv', requirePermission('reports.export'), exportLimiter, validate({ query: reportExportQuery }), async (req, res, next) => {
  try {
    const q = req.query as unknown as Q & { kind: 'periods' | 'failed' | 'students' | 'categories' };
    const r = await buildReport(q);
    const pct = (x: number | null) => (x === null ? '' : (x * 100).toFixed(1));
    let csv: string;
    if (q.kind === 'periods') {
      csv = toCsv(r.periods, [
        { header: `Period starting (${q.granularity})`, value: (p) => p.period },
        { header: 'Records', value: (p) => p.count },
        { header: 'Successful', value: (p) => p.successful },
        { header: 'Failed', value: (p) => p.failed },
        { header: 'Pending', value: (p) => p.pending },
        { header: 'Reversed', value: (p) => p.reversed },
        { header: 'Success rate %', value: (p) => pct(p.successRate) },
        { header: 'Income recorded (KES)', value: (p) => kesValue(p.incomeCents) },
        { header: 'Expenses recorded (KES)', value: (p) => kesValue(p.expenseCents) },
      ]);
    } else if (q.kind === 'failed') {
      csv = toCsv(r.failed, [
        { header: 'Reference', value: (t) => t.reference },
        { header: 'Date (UTC)', value: (t) => new Date(t.occurredAt).toISOString() },
        { header: 'Status', value: (t) => t.status },
        { header: 'Type', value: (t) => t.type },
        { header: 'Amount (KES)', value: (t) => kesValue(t.amountCents) },
        { header: 'Student email', value: (t) => t.userEmail },
      ]);
    } else if (q.kind === 'students') {
      csv = toCsv(r.students, [
        { header: 'Student ID', value: (s) => s.userId },
        { header: 'Name', value: (s) => s.fullName },
        { header: 'Email', value: (s) => s.email },
        { header: 'Records', value: (s) => s.count },
        { header: 'Income recorded (KES)', value: (s) => kesValue(s.incomeCents) },
        { header: 'Expenses recorded (KES)', value: (s) => kesValue(s.expenseCents) },
        { header: 'Last record (UTC)', value: (s) => new Date(s.lastAt).toISOString() },
      ]);
    } else {
      csv = toCsv(r.categories, [
        { header: 'Category', value: (c) => c.name },
        { header: 'Records', value: (c) => c.count },
        { header: 'Amount (KES)', value: (c) => kesValue(c.amountCents) },
      ]);
    }
    await audit(req, 'reports.export', {}, { kind: q.kind, from: r.range.from, to: r.range.to, granularity: q.granularity, categoryId: q.categoryId ?? null });
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="pesaflex-${q.kind}-${r.range.from}-to-${r.range.to}.csv"`,
    }).send(csv);
  } catch (e) { next(e); }
});
