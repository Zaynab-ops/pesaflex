/**
 * M-Pesa payments for groups and loans. A payment request is created first (pending), Daraja is
 * asked to collect or pay, and only the callback (real or simulated) applies the effects, inside
 * one database transaction: the group ledger, the student's own records, the loan and the plan.
 * A callback for a request that is no longer pending is ignored, so a repeated callback can never
 * count money twice.
 */
import type { PoolClient } from 'pg';
import { pool, query } from '../db/pool.js';
import { raiseAlert } from './alerts.js';
import { audit } from './audit.js';
import { b2cPayout, darajaMode, onPaymentResult, stkPush, type PaymentResult } from './daraja.js';
import { notify } from './notify.js';
import { nairobiDate } from './time.js';
import type { PaymentKind } from '../../../shared/groups.js';

const kes = (c: number) => `KSh ${Math.round(c / 100).toLocaleString('en-KE')}`;

export interface NewPayment {
  kind: PaymentKind; userId: string; phone: string; amountCents: number;
  groupId?: string; loanId?: string; instalmentId?: string; reference: string; description: string;
}

/** Records the request and asks M-Pesa. If M-Pesa refuses straight away, the request is marked failed. */
export async function startPayment(p: NewPayment) {
  const { rows: [row] } = await query<{ id: string }>(
    `INSERT INTO payment_requests (kind, user_id, group_id, loan_id, instalment_id, amount_cents, phone, simulated)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [p.kind, p.userId, p.groupId ?? null, p.loanId ?? null, p.instalmentId ?? null, p.amountCents, p.phone, darajaMode() === 'simulate']);
  try {
    const r = p.kind === 'contribution' || p.kind === 'repayment'
      ? await stkPush({ phone: p.phone, amountCents: p.amountCents, reference: p.reference, description: p.description })
      : await b2cPayout({ phone: p.phone, amountCents: p.amountCents, remarks: p.description, occasion: p.reference });
    await query('UPDATE payment_requests SET provider_ref = $2 WHERE id = $1', [row!.id, r.providerRef]);
    r.afterSaved?.(); // a simulated callback may only arrive once the reference is stored
    return { id: row!.id, providerRef: r.providerRef };
  } catch (e) {
    await query(`UPDATE payment_requests SET status = 'failed', result_desc = $2, completed_at = now() WHERE id = $1`, [row!.id, (e as Error).message.slice(0, 200)]);
    throw e;
  }
}

type Req = {
  id: string; kind: PaymentKind; user_id: string; group_id: string | null; loan_id: string | null; instalment_id: string | null;
  amount_cents: number; status: string; simulated: boolean;
};

/**
 * Applies a confirmed (or failed) M-Pesa result. Safe to call more than once for the same result.
 * A callback can, rarely, arrive before our own request has stored the reference; it then waits
 * briefly for it instead of being lost.
 */
export async function settlePayment(r: PaymentResult, attempt = 0): Promise<{ applied: boolean }> {
  if (attempt < 5) {
    const { rowCount } = await query('SELECT 1 FROM payment_requests WHERE provider_ref = $1', [r.providerRef]);
    if (!rowCount) { await new Promise((res) => setTimeout(res, 400)); return settlePayment(r, attempt + 1); }
  }
  const client = await pool.connect();
  let after: (() => Promise<void>) | null = null;
  try {
    await client.query('BEGIN');
    const { rows: [req] } = await client.query<Req>(
      `SELECT id, kind, user_id, group_id, loan_id, instalment_id, amount_cents, status, simulated
         FROM payment_requests WHERE provider_ref = $1 FOR UPDATE`, [r.providerRef]);
    if (!req || req.status !== 'pending') { await client.query('ROLLBACK'); return { applied: false }; }
    const amount = Number(req.amount_cents);
    // the amount M-Pesa reports must match what was asked for; anything else is held for staff
    const mismatch = r.success && r.amountCents !== null && r.amountCents !== amount;
    if (!r.success || mismatch) {
      await client.query(`UPDATE payment_requests SET status = 'failed', result_code = $2, result_desc = $3, completed_at = now() WHERE id = $1`,
        [req.id, r.resultCode, mismatch ? `Amount mismatch: asked ${amount}, M-Pesa reported ${r.amountCents}` : r.resultDesc]);
      if (req.kind === 'loan_payout' && req.loan_id) {
        await client.query(`UPDATE loans SET status = 'approved' WHERE id = $1 AND status = 'disbursing'`, [req.loan_id]);
      }
      await client.query('COMMIT');
      after = async () => {
        await raiseAlert(req.user_id, { type: 'PAYMENT', severity: 'WARNING', subjectId: req.id, day: nairobiDate(),
          message: `Your M-Pesa ${label(req.kind)} of ${kes(amount)} did not go through: ${mismatch ? 'the amount did not match' : r.resultDesc}. No money was recorded.` });
        if (mismatch) await notify({ kind: 'failed_transaction', severity: 'warning', title: 'M-Pesa amount mismatch', body: `Payment ${req.id}: expected ${amount}, got ${r.amountCents}`, target: { type: 'payment', id: req.id } });
      };
      return { applied: true };
    }
    const txnId = await applyEffects(client, req, amount, r.receipt);
    await client.query(`UPDATE payment_requests SET status = 'success', result_code = $2, result_desc = $3, mpesa_receipt = $4, transaction_id = $5, completed_at = now() WHERE id = $1`,
      [req.id, r.resultCode, r.resultDesc, r.receipt, txnId]);
    await client.query('COMMIT');
    after = async () => {
      await raiseAlert(req.user_id, { type: 'PAYMENT', severity: 'INFO', subjectId: req.id, day: nairobiDate(),
        message: `M-Pesa confirmed your ${label(req.kind)} of ${kes(amount)}${r.receipt ? ` (${r.receipt})` : ''}${req.simulated ? '. This was a simulation: no real money moved' : ''}.` });
      if (req.kind === 'loan_payout' && req.loan_id) await audit(null, 'loan.disbursed', { type: 'loan', id: req.loan_id }, { amountCents: amount, receipt: r.receipt });
      if (req.kind === 'repayment' && req.loan_id) await audit(null, 'loan.repayment', { type: 'loan', id: req.loan_id }, { amountCents: amount, receipt: r.receipt });
      if (req.kind === 'group_payout' && req.group_id) await audit(null, 'group.payout', { type: 'group', id: req.group_id }, { amountCents: amount, receipt: r.receipt });
    };
    return { applied: true };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
    if (after) await after().catch((e) => console.error('[payments] follow-up failed', e));
  }
}
onPaymentResult(async (r) => { await settlePayment(r); });

const label = (k: PaymentKind) => ({ contribution: 'group contribution', repayment: 'loan repayment', loan_payout: 'loan', group_payout: 'group payout' })[k];

async function categoryId(client: PoolClient, slug: string) {
  const { rows: [c] } = await client.query<{ id: string }>('SELECT id FROM categories WHERE slug = $1', [slug]);
  return c!.id;
}
async function groupName(client: PoolClient, id: string) {
  const { rows: [g] } = await client.query<{ name: string }>('SELECT name FROM savings_groups WHERE id = $1', [id]);
  return g?.name ?? 'group';
}

/** The money has moved: write it to the group ledger, the student's records, the loan and the plan. */
async function applyEffects(client: PoolClient, req: Req, amount: number, receipt: string | null): Promise<string> {
  const now = new Date().toISOString();
  const insertTxn = async (type: 'income' | 'expense', category: string | null, note: string) => {
    const { rows: [t] } = await client.query<{ id: string }>(
      `INSERT INTO transactions (user_id, type, amount_cents, category_id, tag, note, mpesa_code, occurred_at, source)
       VALUES ($1, $2, $3, $4, 'MPESA', $5, $6, $7, 'provider') RETURNING id`,
      [req.user_id, type, amount, category, note.slice(0, 140), receipt && /^[A-Z0-9]{10}$/.test(receipt) ? receipt : null, now]);
    return t!.id;
  };
  const ledger = (kind: string, cycle: number | null = null) => client.query(
    `INSERT INTO group_ledger (group_id, user_id, kind, amount_cents, cycle_no, payment_id, loan_id) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [req.group_id, req.user_id, kind, amount, cycle, req.id, req.loan_id]);

  if (req.kind === 'contribution') {
    const { rows: [g] } = await client.query<{ starts_on: string; frequency: 'weekly' | 'monthly'; name: string }>(
      'SELECT starts_on, frequency, name FROM savings_groups WHERE id = $1', [req.group_id]);
    const { cycleOf } = await import('./lending.js');
    await ledger('contribution', cycleOf(g!.starts_on, g!.frequency, nairobiDate()).cycleNo);
    return insertTxn('expense', await categoryId(client, 'chama-contribution'), `Contribution to ${g!.name}`);
  }
  if (req.kind === 'group_payout') {
    const { rows: [g] } = await client.query<{ starts_on: string; frequency: 'weekly' | 'monthly'; name: string }>(
      'SELECT starts_on, frequency, name FROM savings_groups WHERE id = $1', [req.group_id]);
    const { cycleOf } = await import('./lending.js');
    await ledger('payout', cycleOf(g!.starts_on, g!.frequency, nairobiDate()).cycleNo);
    return insertTxn('income', null, `Payout from ${g!.name}`);
  }
  if (req.kind === 'repayment') {
    await ledger('repayment');
    const { rows: [ins] } = await client.query<{ essential_id: string | null }>(
      `UPDATE loan_instalments SET paid_at = now() WHERE id = $1 AND paid_at IS NULL RETURNING essential_id`, [req.instalment_id]);
    if (ins?.essential_id) await client.query(`UPDATE plan_essentials SET is_paid = true, paid_at = now() WHERE id = $1`, [ins.essential_id]);
    const { rows: [left] } = await client.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM loan_instalments WHERE loan_id = $1 AND paid_at IS NULL`, [req.loan_id]);
    if (left!.n === 0) await client.query(`UPDATE loans SET status = 'repaid', repaid_at = now() WHERE id = $1`, [req.loan_id]);
    return insertTxn('expense', await categoryId(client, 'loan-repayment'), `Loan repayment to ${await groupName(client, req.group_id!)}`);
  }
  // loan_payout: the loan is now live; its repayments become essentials in the borrower's plan
  await ledger('loan_out');
  await client.query(`UPDATE loans SET status = 'disbursed', disbursed_at = now() WHERE id = $1`, [req.loan_id]);
  await addRepaymentsToPlan(client, req.user_id, req.loan_id!);
  return insertTxn('income', null, `Loan from ${await groupName(client, req.group_id!)}`);
}

/**
 * Repayments due before the active plan ends are added to it as essentials (WF-11: "repayments will
 * be added to your essentials"), which lowers the flexible money and the daily limit from now on.
 */
export async function addRepaymentsToPlan(client: PoolClient, userId: string, loanId: string) {
  const { rows: [plan] } = await client.query<{ id: string; end_date: string; start_date: string; flexible_cents: number }>(
    `SELECT id, start_date, end_date, flexible_cents FROM survival_plans WHERE user_id = $1 AND status = 'active' FOR UPDATE`, [userId]);
  if (!plan) return;
  const { rows: due } = await client.query<{ id: string; seq: number; due_date: string; amount_cents: number }>(
    `SELECT id, seq, due_date, amount_cents FROM loan_instalments WHERE loan_id = $1 AND essential_id IS NULL AND paid_at IS NULL AND due_date <= $2 ORDER BY seq`,
    [loanId, plan.end_date]);
  if (!due.length) return;
  const cat = await categoryId(client, 'loan-repayment');
  let total = 0;
  for (const d of due) {
    const { rows: [e] } = await client.query<{ id: string }>(
      `INSERT INTO plan_essentials (plan_id, name, amount_cents, category_id, due_date, sort_order) VALUES ($1, $2, $3, $4, $5, 900 + $6) RETURNING id`,
      [plan.id, `Loan repayment ${d.seq}`, d.amount_cents, cat, d.due_date, d.seq]);
    await client.query('UPDATE loan_instalments SET essential_id = $2 WHERE id = $1', [d.id, e!.id]);
    total += Number(d.amount_cents);
  }
  const days = Math.round((Date.parse(plan.end_date) - Date.parse(plan.start_date)) / 86_400_000) + 1;
  const flexible = Number(plan.flexible_cents) - total;
  await client.query(
    `UPDATE survival_plans SET essentials_cents = essentials_cents + $2, flexible_cents = $3, daily_limit_cents = $4 WHERE id = $1`,
    [plan.id, total, Math.max(0, flexible), Math.max(0, Math.floor(flexible / days))]);
}
