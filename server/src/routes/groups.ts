import { randomInt } from 'node:crypto';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { pool, query } from '../db/pool.js';
import { raiseAlert } from '../lib/alerts.js';
import { audit } from '../lib/audit.js';
import { darajaEnabled } from '../lib/daraja.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/http.js';
import {
  affordability, borrowLimit, checkRequest, cycleOf, loanFee, payoutPositionFor, schedule, votesNeeded,
} from '../lib/lending.js';
import { startPayment } from '../lib/payments.js';
import { getSettings } from '../lib/settings.js';
import { addDays } from '../lib/survival.js';
import { nairobiDate } from '../lib/time.js';
import { validate } from '../middleware/validate.js';
import { loadPlan } from './survival.js';
import {
  groupInput, joinInput, loanInput, repayInput, voteInput, LOAN_PURPOSE_LABELS,
  type GroupDetail, type GroupInput, type GroupSummary, type Instalment, type LoanInput, type LoanQuote, type LoanSummary,
  type PaymentSummary,
} from '../../../shared/groups.js';
import { idParam } from '../../../shared/schemas.js';

/**
 * Group savings (chamas, FR14) and peer-to-peer loans (FR17) for students. Mounted under
 * /api/student, so every route runs as the signed-in student; membership is checked on each one.
 */
export const groupsRouter = Router();
const uid = (req: Request) => req.user!.id;
const kes = (c: number) => `KSh ${Math.round(c / 100).toLocaleString('en-KE')}`;

type GroupRow = { id: string; name: string; join_code: string; contribution_cents: number; frequency: 'weekly' | 'monthly';
  loan_fee_percent: string; starts_on: string; role: 'chair' | 'member' };

async function membership(groupId: string, userId: string) {
  const { rows: [g] } = await query<GroupRow>(
    `SELECT g.id, g.name, g.join_code, g.contribution_cents, g.frequency, g.loan_fee_percent, g.starts_on, m.role
       FROM savings_groups g JOIN group_members m ON m.group_id = g.id AND m.user_id = $2 AND m.left_at IS NULL
      WHERE g.id = $1 AND g.closed_at IS NULL`, [groupId, userId]);
  if (!g) throw notFound('Group');
  return g;
}

/** Money in the pool and what is out on loan, from the append-only ledger. */
async function poolOf(groupId: string) {
  const { rows: [r] } = await query<{ contributed: number; repaid: number; lent: number; paid_out: number }>(
    `SELECT coalesce(sum(amount_cents) FILTER (WHERE kind = 'contribution'), 0) AS contributed,
            coalesce(sum(amount_cents) FILTER (WHERE kind = 'repayment'), 0) AS repaid,
            coalesce(sum(amount_cents) FILTER (WHERE kind = 'loan_out'), 0) AS lent,
            coalesce(sum(amount_cents) FILTER (WHERE kind = 'payout'), 0) AS paid_out
       FROM group_ledger WHERE group_id = $1`, [groupId]);
  const contributed = Number(r!.contributed); const repaid = Number(r!.repaid); const lent = Number(r!.lent); const paidOut = Number(r!.paid_out);
  // what is still owed on disbursed loans (principal + fee, minus repayments made)
  const { rows: [o] } = await query<{ owed: number }>(
    `SELECT coalesce(sum(i.amount_cents), 0) AS owed FROM loan_instalments i JOIN loans l ON l.id = i.loan_id
      WHERE l.group_id = $1 AND l.status = 'disbursed' AND i.paid_at IS NULL`, [groupId]);
  // loans approved but not yet paid out are already committed
  const { rows: [c] } = await query<{ committed: number }>(
    `SELECT coalesce(sum(principal_cents), 0) AS committed FROM loans WHERE group_id = $1 AND status IN ('approved', 'disbursing')`, [groupId]);
  return {
    balanceCents: contributed + repaid - lent - paidOut,
    availableCents: contributed + repaid - lent - paidOut - Number(c!.committed),
    contributedCents: contributed,
    outstandingCents: Number(o!.owed) + Number(c!.committed),
  };
}

async function myContributions(groupId: string, userId: string) {
  const { rows: [r] } = await query<{ s: number }>(
    `SELECT coalesce(sum(amount_cents), 0) AS s FROM group_ledger WHERE group_id = $1 AND user_id = $2 AND kind = 'contribution'`, [groupId, userId]);
  return Number(r!.s);
}

async function summary(g: GroupRow, userId: string): Promise<GroupSummary> {
  const cyc = cycleOf(g.starts_on, g.frequency, nairobiDate());
  const [{ rows: [m] }, pool_, { rows: [paid] }] = await Promise.all([
    query<{ n: number }>('SELECT count(*)::int AS n FROM group_members WHERE group_id = $1 AND left_at IS NULL', [g.id]),
    poolOf(g.id),
    query<{ n: number }>(`SELECT count(*)::int AS n FROM group_ledger WHERE group_id = $1 AND user_id = $2 AND kind = 'contribution' AND cycle_no = $3`, [g.id, userId, cyc.cycleNo]),
  ]);
  return {
    id: g.id, name: g.name, joinCode: g.join_code, contributionCents: Number(g.contribution_cents), frequency: g.frequency,
    loanFeePercent: Number(g.loan_fee_percent), startsOn: g.starts_on, myRole: g.role, memberCount: m!.n,
    balanceCents: pool_.balanceCents, cycleNo: cyc.cycleNo, cycleStart: cyc.start, cycleEnd: cyc.end, paidThisCycle: paid!.n > 0,
  };
}

async function phoneOf(userId: string) {
  const { rows: [u] } = await query<{ phone: string | null }>('SELECT phone FROM users WHERE id = $1', [userId]);
  if (!u?.phone) throw badRequest('Add your M-Pesa phone number under Profile first');
  return u.phone;
}
const needDaraja = () => { if (!darajaEnabled()) throw badRequest('M-Pesa payments are not switched on for PesaFlex yet'); };

// ===================================================================== groups
groupsRouter.get('/groups', async (req, res, next) => {
  try {
    const { rows } = await query<GroupRow>(
      `SELECT g.id, g.name, g.join_code, g.contribution_cents, g.frequency, g.loan_fee_percent, g.starts_on, m.role
         FROM savings_groups g JOIN group_members m ON m.group_id = g.id AND m.user_id = $1 AND m.left_at IS NULL
        WHERE g.closed_at IS NULL ORDER BY m.joined_at`, [uid(req)]);
    res.json({ groups: await Promise.all(rows.map((g) => summary(g, uid(req)))) });
  } catch (e) { next(e); }
});

groupsRouter.post('/groups', validate({ body: groupInput }), async (req, res, next) => {
  try {
    const g = req.body as GroupInput;
    const { rows: [n] } = await query<{ n: number }>('SELECT count(*)::int AS n FROM group_members WHERE user_id = $1 AND left_at IS NULL', [uid(req)]);
    if (n!.n >= 5) throw badRequest('You can be in at most 5 groups');
    if (g.startsOn < addDays(nairobiDate(), -31)) throw badRequest('The start date can be at most a month ago');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      let id = '';
      for (let i = 0; i < 5 && !id; i++) {
        const code = Array.from({ length: 6 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[randomInt(32)]).join('');
        const { rows: [row] } = await client.query<{ id: string }>(
          `INSERT INTO savings_groups (name, join_code, contribution_cents, frequency, loan_fee_percent, starts_on, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (join_code) DO NOTHING RETURNING id`,
          [g.name, code, g.contributionCents, g.frequency, g.loanFeePercent, g.startsOn, uid(req)]);
        id = row?.id ?? '';
      }
      await client.query(`INSERT INTO group_members (group_id, user_id, role, payout_position) VALUES ($1, $2, 'chair', 1)`, [id, uid(req)]);
      await client.query('COMMIT');
      await audit(req, 'group.create', { type: 'group', id }, { name: g.name });
      res.status(201).json({ group: await summary(await membership(id, uid(req)), uid(req)) });
    } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { client.release(); }
  } catch (e) { next(e); }
});

groupsRouter.post('/groups/join', validate({ body: joinInput }), async (req, res, next) => {
  try {
    const { code } = req.body as { code: string };
    const { rows: [g] } = await query<{ id: string }>('SELECT id FROM savings_groups WHERE join_code = $1 AND closed_at IS NULL', [code]);
    if (!g) throw notFound('Group with that code');
    const { rows: [m] } = await query<{ n: number; pos: number }>(
      'SELECT count(*)::int AS n, coalesce(max(payout_position), 0)::int AS pos FROM group_members WHERE group_id = $1 AND left_at IS NULL', [g.id]);
    if (m!.n >= 30) throw badRequest('This group is full (30 members)');
    const { rowCount } = await query(
      `INSERT INTO group_members (group_id, user_id, payout_position) VALUES ($1, $2, $3)
       ON CONFLICT (group_id, user_id) DO UPDATE SET left_at = NULL, payout_position = EXCLUDED.payout_position WHERE group_members.left_at IS NOT NULL`,
      [g.id, uid(req), m!.pos + 1]);
    if (!rowCount) throw conflict('You are already in this group');
    await audit(req, 'group.join', { type: 'group', id: g.id });
    res.status(201).json({ group: await summary(await membership(g.id, uid(req)), uid(req)) });
  } catch (e) { next(e); }
});

groupsRouter.get('/groups/:id', validate({ params: idParam }), async (req, res, next) => {
  try {
    const g = await membership(req.params.id as string, uid(req));
    const s = await summary(g, uid(req));
    const settings = await getSettings();
    const [{ rows: members }, { rows: [col] }, pool_, mine, { rows: pend }] = await Promise.all([
      query<{ user_id: string; full_name: string; role: 'chair' | 'member'; payout_position: number; paid: boolean }>(
        `SELECT m.user_id, u.full_name, m.role, m.payout_position,
                EXISTS (SELECT 1 FROM group_ledger l WHERE l.group_id = m.group_id AND l.user_id = m.user_id AND l.kind = 'contribution' AND l.cycle_no = $2) AS paid
           FROM group_members m JOIN users u ON u.id = m.user_id WHERE m.group_id = $1 AND m.left_at IS NULL ORDER BY m.payout_position`,
        [g.id, s.cycleNo]),
      query<{ s: number }>(`SELECT coalesce(sum(amount_cents), 0) AS s FROM group_ledger WHERE group_id = $1 AND kind = 'contribution' AND cycle_no = $2`, [g.id, s.cycleNo]),
      poolOf(g.id),
      myContributions(g.id, uid(req)),
      query<PaymentRow>(`SELECT ${PAYMENT_COLS} FROM payment_requests WHERE user_id = $1 AND group_id = $2 AND status = 'pending' ORDER BY created_at DESC`, [uid(req), g.id]),
    ]);
    const recipientPos = payoutPositionFor(Math.max(1, s.cycleNo), members.length);
    const recipient = members.find((m, i) => i + 1 === recipientPos);
    const detail: GroupDetail = {
      ...s,
      members: members.map((m) => ({
        userId: m.user_id, name: shortName(m.full_name), role: m.role, payoutPosition: m.payout_position, paidThisCycle: m.paid, isMe: m.user_id === uid(req),
      })),
      nextPayout: recipient ? { userId: recipient.user_id, name: shortName(recipient.full_name), date: s.cycleEnd } : null,
      collectedThisCycleCents: Number(col!.s),
      myContributionsCents: mine,
      myLimitCents: borrowLimit({ myContributionsCents: mine, poolCents: pool_.availableCents, outstandingCents: pool_.outstandingCents, contributedTotalCents: pool_.contributedCents, rules: settings.lending }),
      loans: await loansFor(uid(req), g.id),
      pending: pend.map(toPayment),
    };
    res.set('Cache-Control', 'no-store').json({ group: detail });
  } catch (e) { next(e); }
});
/** Members see each other's first name and initial only ("Jane W."), never full names or phone numbers. */
const shortName = (full: string) => { const [a, b] = full.trim().split(/\s+/); return b ? `${a} ${b[0]}.` : a ?? ''; };

groupsRouter.post('/groups/:id/contribute', validate({ params: idParam }), async (req, res, next) => {
  try {
    needDaraja();
    const g = await membership(req.params.id as string, uid(req));
    const s = await summary(g, uid(req));
    if (s.cycleNo < 1) throw badRequest(`Contributions start on ${g.starts_on}`);
    if (s.paidThisCycle) throw conflict('You have already contributed for this cycle');
    const { rowCount } = await query(`SELECT 1 FROM payment_requests WHERE user_id = $1 AND group_id = $2 AND kind = 'contribution' AND status = 'pending' AND created_at > now() - interval '15 minutes'`, [uid(req), g.id]);
    if (rowCount) throw conflict('A contribution is already waiting for your M-PESA PIN. Check your phone.');
    const pay = await startPayment({ kind: 'contribution', userId: uid(req), phone: await phoneOf(uid(req)), amountCents: Number(g.contribution_cents),
      groupId: g.id, reference: g.join_code, description: 'Chama' });
    res.status(202).json({ paymentId: pay.id });
  } catch (e) { next(e); }
});

/** The chair pays this cycle's collection to the member whose turn it is (merry-go-round), by M-Pesa B2C. */
groupsRouter.post('/groups/:id/payout', validate({ params: idParam }), async (req, res, next) => {
  try {
    needDaraja();
    const g = await membership(req.params.id as string, uid(req));
    if (g.role !== 'chair') throw forbidden('Only the chair can pay out');
    const s = await summary(g, uid(req));
    const { rows: members } = await query<{ user_id: string }>('SELECT user_id FROM group_members WHERE group_id = $1 AND left_at IS NULL ORDER BY payout_position', [g.id]);
    const to = members[payoutPositionFor(Math.max(1, s.cycleNo), members.length) - 1]!.user_id;
    const { rows: [done] } = await query<{ n: number }>(`SELECT count(*)::int AS n FROM group_ledger WHERE group_id = $1 AND kind = 'payout' AND cycle_no = $2`, [g.id, s.cycleNo]);
    if (done!.n) throw conflict('This cycle has already been paid out');
    const { rows: [col] } = await query<{ s: number }>(`SELECT coalesce(sum(amount_cents), 0) AS s FROM group_ledger WHERE group_id = $1 AND kind = 'contribution' AND cycle_no = $2`, [g.id, s.cycleNo]);
    const amount = Number(col!.s);
    const pool_ = await poolOf(g.id);
    if (amount <= 0) throw badRequest('Nothing has been collected this cycle yet');
    if (amount > pool_.availableCents) throw badRequest('Part of this cycle is out on loan; wait for repayments before paying out');
    const pay = await startPayment({ kind: 'group_payout', userId: to, phone: await phoneOf(to), amountCents: amount, groupId: g.id,
      reference: `${g.join_code}-C${s.cycleNo}`, description: `${g.name} payout, cycle ${s.cycleNo}` });
    await audit(req, 'group.payout_start', { type: 'group', id: g.id }, { cycle: s.cycleNo, amountCents: amount, to });
    res.status(202).json({ paymentId: pay.id });
  } catch (e) { next(e); }
});

groupsRouter.post('/groups/:id/leave', validate({ params: idParam }), async (req, res, next) => {
  try {
    const g = await membership(req.params.id as string, uid(req));
    const { rowCount } = await query(`SELECT 1 FROM loans WHERE group_id = $1 AND borrower_id = $2 AND status IN ('voting', 'approved', 'disbursing', 'disbursed')`, [g.id, uid(req)]);
    if (rowCount) throw badRequest('Repay or cancel your loan before leaving the group');
    if (g.role === 'chair') {
      const { rows: [m] } = await query<{ n: number }>('SELECT count(*)::int AS n FROM group_members WHERE group_id = $1 AND left_at IS NULL', [g.id]);
      if (m!.n > 1) throw badRequest('The chair cannot leave while others are in the group');
      await query('UPDATE savings_groups SET closed_at = now() WHERE id = $1', [g.id]);
    }
    await query('UPDATE group_members SET left_at = now() WHERE group_id = $1 AND user_id = $2', [g.id, uid(req)]);
    await audit(req, 'group.leave', { type: 'group', id: g.id });
    res.status(204).end();
  } catch (e) { next(e); }
});

// ===================================================================== loans
const quoteQuery = z.object({
  principalCents: z.coerce.number().int().min(100).max(10_000_000).refine((n) => n % 100 === 0, 'Use whole shillings'),
  instalments: z.coerce.number().int().min(1).max(6),
  firstDueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
}).strict();

/** Everything WF-11 shows before the request is sent: pool, limit, fee, schedule and the affordability check. */
async function quote(userId: string, g: GroupRow, l: { principalCents: number; instalments: number; firstDueDate: string }): Promise<LoanQuote> {
  const settings = await getSettings();
  const rules = settings.lending;
  const [pool_, mine, { rows: [open] }, { rows: [planRow] }] = await Promise.all([
    poolOf(g.id), myContributions(g.id, userId),
    query<{ n: number }>(`SELECT count(*)::int AS n FROM loans WHERE group_id = $1 AND borrower_id = $2 AND status IN ('voting', 'approved', 'disbursing', 'disbursed')`, [g.id, userId]),
    query<{ id: string }>(`SELECT id FROM survival_plans WHERE user_id = $1 AND status = 'active'`, [userId]),
  ]);
  const limit = borrowLimit({ myContributionsCents: mine, poolCents: pool_.availableCents, outstandingCents: pool_.outstandingCents, contributedTotalCents: pool_.contributedCents, rules });
  const fee = loanFee(l.principalCents, Number(g.loan_fee_percent));
  const sched = schedule(l.principalCents + fee, l.instalments, l.firstDueDate);
  let planPos: { today: string; endDate: string; remainingFlexibleCents: number; daysLeft: number } | null = null;
  if (planRow) {
    const plan = await loadPlan(userId, planRow.id);
    if (plan.status_ && !plan.status_.ended) planPos = { today: plan.status_.today, endDate: plan.endDate, remainingFlexibleCents: plan.status_.remainingFlexibleCents, daysLeft: plan.status_.daysLeft };
  }
  const aff = affordability({ plan: planPos, schedule: sched, affordabilityPercent: rules.affordabilityPercent });
  const problems = checkRequest({
    principalCents: l.principalCents, limitCents: limit, instalments: l.instalments, firstDueDate: l.firstDueDate, today: nairobiDate(),
    lastDueDate: sched.at(-1)!.dueDate, rules, affordable: aff.ok, hasOpenLoan: open!.n > 0, enabled: rules.enabled,
  });
  return {
    poolCents: pool_.availableCents, limitCents: limit, myContributionsCents: mine, limitMultiplier: rules.limitMultiplier,
    feePercent: Number(g.loan_fee_percent), feeCents: fee, totalCents: l.principalCents + fee, schedule: sched,
    affordability: aff, allowed: problems.length === 0, problems,
  };
}

groupsRouter.get('/groups/:id/loans/quote', validate({ params: idParam, query: quoteQuery }), async (req, res, next) => {
  try {
    const g = await membership(req.params.id as string, uid(req));
    res.set('Cache-Control', 'no-store').json({ quote: await quote(uid(req), g, req.query as unknown as LoanInput) });
  } catch (e) { next(e); }
});

groupsRouter.post('/groups/:id/loans', validate({ params: idParam, body: loanInput }), async (req, res, next) => {
  try {
    const l = req.body as LoanInput;
    const g = await membership(req.params.id as string, uid(req));
    const q = await quote(uid(req), g, l);
    if (!q.allowed) throw badRequest(q.problems.join(' '));
    const { rows: members } = await query<{ user_id: string }>('SELECT user_id FROM group_members WHERE group_id = $1 AND left_at IS NULL', [g.id]);
    const needed = votesNeeded(members.length);
    const client = await pool.connect();
    let loanId = '';
    try {
      await client.query('BEGIN');
      const { rows: [loan] } = await client.query<{ id: string }>(
        `INSERT INTO loans (group_id, borrower_id, principal_cents, fee_cents, purpose, votes_needed) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [g.id, uid(req), l.principalCents, q.feeCents, l.purpose, needed]);
      loanId = loan!.id;
      for (const s of q.schedule) {
        await client.query('INSERT INTO loan_instalments (loan_id, seq, due_date, amount_cents) VALUES ($1, $2, $3, $4)', [loanId, s.seq, s.dueDate, s.amountCents]);
      }
      await client.query('INSERT INTO loan_votes (loan_id, voter_id, approve) VALUES ($1, $2, true)', [loanId, uid(req)]); // the request counts as the borrower's approval
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      if ((e as { code?: string }).code === '23505') throw conflict('You already have a loan in this group');
      throw e;
    } finally { client.release(); }
    await audit(req, 'loan.request', { type: 'loan', id: loanId }, { groupId: g.id, principalCents: l.principalCents, instalments: l.instalments });
    const { rows: [me] } = await query<{ full_name: string }>('SELECT full_name FROM users WHERE id = $1', [uid(req)]);
    for (const m of members.filter((x) => x.user_id !== uid(req))) {
      await raiseAlert(m.user_id, { type: 'LOAN_VOTE', severity: 'INFO', subjectId: loanId, day: nairobiDate(),
        message: `${shortName(me!.full_name)} asked ${g.name} for a loan of ${kes(l.principalCents)} (${LOAN_PURPOSE_LABELS[l.purpose]}). Your vote is needed.` });
    }
    await decide(loanId);
    res.status(201).json({ loan: (await loansFor(uid(req), g.id)).find((x) => x.id === loanId) });
  } catch (e) { next(e); }
});

/** Approves on a majority, rejects when a majority is no longer possible, and pays out approved loans. */
async function decide(loanId: string) {
  const { rows: [l] } = await query<{ id: string; group_id: string; borrower_id: string; principal_cents: number; votes_needed: number; status: string }>(
    'SELECT id, group_id, borrower_id, principal_cents, votes_needed, status FROM loans WHERE id = $1', [loanId]);
  if (!l || l.status !== 'voting') return;
  const { rows: [v] } = await query<{ yes: number; no: number; members: number }>(
    `SELECT count(*) FILTER (WHERE approve)::int AS yes, count(*) FILTER (WHERE NOT approve)::int AS no,
            (SELECT count(*)::int FROM group_members WHERE group_id = $2 AND left_at IS NULL) AS members
       FROM loan_votes WHERE loan_id = $1`, [loanId, l.group_id]);
  if (v!.yes >= l.votes_needed) {
    const pool_ = await poolOf(l.group_id);
    if (Number(l.principal_cents) > pool_.availableCents) return; // waits until there is money in the pool
    await query(`UPDATE loans SET status = 'approved', decided_at = now() WHERE id = $1 AND status = 'voting'`, [loanId]);
    await audit(null, 'loan.approved', { type: 'loan', id: loanId }, { yes: v!.yes, needed: l.votes_needed });
    await disburse(loanId);
  } else if (v!.members - v!.no < l.votes_needed) {
    await query(`UPDATE loans SET status = 'rejected', decided_at = now() WHERE id = $1 AND status = 'voting'`, [loanId]);
    await audit(null, 'loan.rejected', { type: 'loan', id: loanId }, { no: v!.no });
    await raiseAlert(l.borrower_id, { type: 'LOAN_UPDATE', severity: 'INFO', subjectId: loanId, day: nairobiDate(),
      message: `Your loan request for ${kes(Number(l.principal_cents))} was not approved by the group.` });
  }
}

async function disburse(loanId: string) {
  const { rows: [l] } = await query<{ group_id: string; borrower_id: string; principal_cents: number; name: string; join_code: string }>(
    `UPDATE loans SET status = 'disbursing' WHERE id = $1 AND status = 'approved'
     RETURNING group_id, borrower_id, principal_cents, (SELECT name FROM savings_groups WHERE id = group_id) AS name,
               (SELECT join_code FROM savings_groups WHERE id = group_id) AS join_code`, [loanId]);
  if (!l) return;
  try {
    await startPayment({ kind: 'loan_payout', userId: l.borrower_id, phone: await phoneOf(l.borrower_id), amountCents: Number(l.principal_cents),
      groupId: l.group_id, loanId, reference: `${l.join_code}-L`, description: `Loan from ${l.name}` });
    await raiseAlert(l.borrower_id, { type: 'LOAN_UPDATE', severity: 'INFO', subjectId: loanId, day: nairobiDate(),
      message: `${l.name} approved your loan of ${kes(Number(l.principal_cents))}. It is being sent to your M-Pesa.` });
  } catch (e) {
    await query(`UPDATE loans SET status = 'approved' WHERE id = $1 AND status = 'disbursing'`, [loanId]);
    console.error('[loans] payout could not start', (e as Error).message);
  }
}

groupsRouter.post('/loans/:id/vote', validate({ params: idParam, body: voteInput }), async (req, res, next) => {
  try {
    const { approve } = req.body as { approve: boolean };
    const { rows: [l] } = await query<{ group_id: string; borrower_id: string; status: string }>('SELECT group_id, borrower_id, status FROM loans WHERE id = $1', [req.params.id]);
    if (!l) throw notFound('Loan');
    await membership(l.group_id, uid(req));
    if (l.borrower_id === uid(req)) throw badRequest('You cannot vote on your own request');
    if (l.status !== 'voting') throw conflict('Voting on this request has closed');
    const { rowCount } = await query('INSERT INTO loan_votes (loan_id, voter_id, approve) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [req.params.id, uid(req), approve]);
    if (!rowCount) throw conflict('You have already voted');
    await audit(req, approve ? 'loan.vote_approve' : 'loan.vote_decline', { type: 'loan', id: req.params.id as string });
    await decide(req.params.id as string);
    res.json({ loan: (await loansFor(uid(req), l.group_id)).find((x) => x.id === req.params.id) });
  } catch (e) { next(e); }
});

groupsRouter.post('/loans/:id/cancel', validate({ params: idParam }), async (req, res, next) => {
  try {
    const { rowCount } = await query(`UPDATE loans SET status = 'cancelled', decided_at = now() WHERE id = $1 AND borrower_id = $2 AND status IN ('voting', 'approved')`, [req.params.id, uid(req)]);
    if (!rowCount) throw notFound('Open loan request');
    await audit(req, 'loan.cancel', { type: 'loan', id: req.params.id as string });
    res.status(204).end();
  } catch (e) { next(e); }
});

/** The chair can retry a payout that M-Pesa did not complete. */
groupsRouter.post('/loans/:id/disburse', validate({ params: idParam }), async (req, res, next) => {
  try {
    needDaraja();
    const { rows: [l] } = await query<{ group_id: string; status: string }>('SELECT group_id, status FROM loans WHERE id = $1', [req.params.id]);
    if (!l) throw notFound('Loan');
    const g = await membership(l.group_id, uid(req));
    if (g.role !== 'chair') throw forbidden('Only the chair can retry a payout');
    if (l.status !== 'approved') throw conflict('This loan is not waiting for a payout');
    await disburse(req.params.id as string);
    res.status(202).json({ ok: true });
  } catch (e) { next(e); }
});

groupsRouter.post('/loans/:id/repay', validate({ params: idParam, body: repayInput }), async (req, res, next) => {
  try {
    needDaraja();
    const { instalmentId } = req.body as { instalmentId: string };
    const { rows: [i] } = await query<{ id: string; amount_cents: number; group_id: string; join_code: string; paid_at: string | null; status: string }>(
      `SELECT i.id, i.amount_cents, l.group_id, g.join_code, i.paid_at, l.status
         FROM loan_instalments i JOIN loans l ON l.id = i.loan_id JOIN savings_groups g ON g.id = l.group_id
        WHERE i.id = $1 AND l.id = $2 AND l.borrower_id = $3`, [instalmentId, req.params.id, uid(req)]);
    if (!i) throw notFound('Instalment');
    if (i.status !== 'disbursed') throw conflict('This loan has not been paid out yet');
    if (i.paid_at) throw conflict('This instalment is already paid');
    const { rowCount } = await query(`SELECT 1 FROM payment_requests WHERE instalment_id = $1 AND status = 'pending' AND created_at > now() - interval '15 minutes'`, [instalmentId]);
    if (rowCount) throw conflict('This repayment is already waiting for your M-PESA PIN. Check your phone.');
    const pay = await startPayment({ kind: 'repayment', userId: uid(req), phone: await phoneOf(uid(req)), amountCents: Number(i.amount_cents),
      groupId: i.group_id, loanId: req.params.id as string, instalmentId, reference: `${i.join_code}-R`, description: 'Loan repay' });
    res.status(202).json({ paymentId: pay.id });
  } catch (e) { next(e); }
});

/** My loans and requests waiting for my vote, across my groups (WF-12). */
groupsRouter.get('/loans', async (req, res, next) => {
  try { res.set('Cache-Control', 'no-store').json({ loans: await loansFor(uid(req)) }); } catch (e) { next(e); }
});

async function loansFor(userId: string, groupId?: string): Promise<LoanSummary[]> {
  const params: unknown[] = [userId];
  let where = `l.group_id IN (SELECT group_id FROM group_members WHERE user_id = $1 AND left_at IS NULL)
               AND (l.borrower_id = $1 OR l.status IN ('voting', 'approved', 'disbursing', 'disbursed')
                    OR (EXISTS (SELECT 1 FROM loan_votes v WHERE v.loan_id = l.id AND v.voter_id = $1) AND l.decided_at > now() - interval '30 days'))`;
  if (groupId) { params.push(groupId); where += ` AND l.group_id = $2`; }
  const { rows } = await query<{ id: string; group_id: string; group_name: string; borrower_id: string; full_name: string; principal_cents: number;
    fee_cents: number; purpose: LoanSummary['purpose']; status: LoanSummary['status']; votes_needed: number; requested_at: string;
    disbursed_at: string | null; yes: number; no: number; members: number; my_vote: boolean | null }>(
    `SELECT l.id, l.group_id, g.name AS group_name, l.borrower_id, u.full_name, l.principal_cents, l.fee_cents, l.purpose, l.status,
            l.votes_needed, l.requested_at, l.disbursed_at,
            (SELECT count(*)::int FROM loan_votes v WHERE v.loan_id = l.id AND v.approve) AS yes,
            (SELECT count(*)::int FROM loan_votes v WHERE v.loan_id = l.id AND NOT v.approve) AS no,
            (SELECT count(*)::int FROM group_members m WHERE m.group_id = l.group_id AND m.left_at IS NULL) AS members,
            (SELECT approve FROM loan_votes v WHERE v.loan_id = l.id AND v.voter_id = $1) AS my_vote
       FROM loans l JOIN savings_groups g ON g.id = l.group_id JOIN users u ON u.id = l.borrower_id
      WHERE ${where} ORDER BY l.requested_at DESC LIMIT 50`, params);
  const ids = rows.map((r) => r.id);
  const { rows: inst } = ids.length ? await query<{ id: string; loan_id: string; seq: number; due_date: string; amount_cents: number; paid_at: string | null }>(
    'SELECT id, loan_id, seq, due_date, amount_cents, paid_at FROM loan_instalments WHERE loan_id = ANY($1::uuid[]) ORDER BY seq', [ids]) : { rows: [] };
  return rows.map((r) => ({
    id: r.id, groupId: r.group_id, groupName: r.group_name, borrowerId: r.borrower_id, borrowerName: shortName(r.full_name), isMine: r.borrower_id === userId,
    principalCents: Number(r.principal_cents), feeCents: Number(r.fee_cents), totalCents: Number(r.principal_cents) + Number(r.fee_cents),
    purpose: r.purpose, status: r.status, votesNeeded: r.votes_needed, approvals: r.yes, rejections: r.no, memberCount: r.members,
    myVote: r.my_vote, requestedAt: r.requested_at, disbursedAt: r.disbursed_at,
    instalments: inst.filter((i) => i.loan_id === r.id).map((i): Instalment => ({ id: i.id, seq: i.seq, dueDate: i.due_date, amountCents: Number(i.amount_cents), paidAt: i.paid_at })),
  }));
}

// ===================================================================== payment status (the app polls while the PIN prompt is open)
type PaymentRow = { id: string; kind: PaymentSummary['kind']; amount_cents: number; status: PaymentSummary['status']; result_desc: string | null; mpesa_receipt: string | null; simulated: boolean; created_at: string };
const PAYMENT_COLS = 'id, kind, amount_cents, status, result_desc, mpesa_receipt, simulated, created_at';
const toPayment = (p: PaymentRow): PaymentSummary => ({
  id: p.id, kind: p.kind, amountCents: Number(p.amount_cents), status: p.status, resultDesc: p.result_desc, mpesaReceipt: p.mpesa_receipt, simulated: p.simulated, createdAt: p.created_at,
});
groupsRouter.get('/payments/:id', validate({ params: idParam }), async (req, res, next) => {
  try {
    const { rows: [p] } = await query<PaymentRow>(`SELECT ${PAYMENT_COLS} FROM payment_requests WHERE id = $1 AND user_id = $2`, [req.params.id, uid(req)]);
    if (!p) throw notFound('Payment');
    res.set('Cache-Control', 'no-store').json({ payment: toPayment(p) });
  } catch (e) { next(e); }
});

