import { Router } from 'express';
import { query } from '../../db/pool.js';
import { darajaMode } from '../../lib/daraja.js';
import { requirePermission } from '../../middleware/auth.js';

/**
 * Group savings and lending at a glance, for staff (FR16). Only totals and counts: no member
 * names, balances or loans of any one student, so staff oversee the feature without reading
 * students' group records.
 */
export const groupsAdminRouter = Router();

groupsAdminRouter.get('/summary', requirePermission('reports.view'), async (_req, res, next) => {
  try {
    const { rows: [g] } = await query<{ groups: number; members: number }>(
      `SELECT count(DISTINCT g.id)::int AS groups, count(m.user_id)::int AS members
         FROM savings_groups g LEFT JOIN group_members m ON m.group_id = g.id AND m.left_at IS NULL WHERE g.closed_at IS NULL`);
    const { rows: [l] } = await query<{ contributed: number; lent: number; repaid: number; paid_out: number }>(
      `SELECT coalesce(sum(amount_cents) FILTER (WHERE kind = 'contribution'), 0) AS contributed,
              coalesce(sum(amount_cents) FILTER (WHERE kind = 'loan_out'), 0) AS lent,
              coalesce(sum(amount_cents) FILTER (WHERE kind = 'repayment'), 0) AS repaid,
              coalesce(sum(amount_cents) FILTER (WHERE kind = 'payout'), 0) AS paid_out FROM group_ledger`);
    const { rows: loans } = await query<{ status: string; n: number; principal: number }>(
      `SELECT status, count(*)::int AS n, coalesce(sum(principal_cents), 0) AS principal FROM loans GROUP BY status`);
    const { rows: [overdue] } = await query<{ n: number; owed: number }>(
      `SELECT count(*)::int AS n, coalesce(sum(i.amount_cents), 0) AS owed FROM loan_instalments i JOIN loans l ON l.id = i.loan_id
        WHERE l.status = 'disbursed' AND i.paid_at IS NULL AND i.due_date < (now() AT TIME ZONE 'Africa/Nairobi')::date`);
    const { rows: pay } = await query<{ status: string; n: number }>(
      `SELECT status, count(*)::int AS n FROM payment_requests WHERE created_at > now() - interval '30 days' GROUP BY status`);
    res.json({
      mpesaMode: darajaMode(),
      groups: g!.groups, members: g!.members,
      ledger: { contributedCents: Number(l!.contributed), lentCents: Number(l!.lent), repaidCents: Number(l!.repaid), paidOutCents: Number(l!.paid_out) },
      loans: Object.fromEntries(loans.map((r) => [r.status, { count: r.n, principalCents: Number(r.principal) }])),
      overdue: { instalments: overdue!.n, owedCents: Number(overdue!.owed) },
      payments30d: Object.fromEntries(pay.map((r) => [r.status, r.n])),
    });
  } catch (e) { next(e); }
});
