/**
 * Background work, run inside the API process once a minute (FR11, FR12, FR17):
 *  - send queued alert deliveries whose quiet hours have ended;
 *  - once each Nairobi day, recalculate every active plan, raise the day's alerts, close plans
 *    whose period has ended, and remind borrowers of repayments due within two days or overdue;
 *  - give up on M-Pesa prompts that were never answered.
 * The daily run is recorded in job_runs, so it happens once per day even with several instances.
 */
import { query } from '../db/pool.js';
import { dispatchDueAlerts, raiseAlert } from './alerts.js';
import { addDays } from './survival.js';
import { nairobiDate } from './time.js';
import { loadPlan, refreshAlerts } from '../routes/survival.js';

const kes = (c: number) => `KSh ${Math.round(c / 100).toLocaleString('en-KE')}`;

export async function runDailyJob(today = nairobiDate()) {
  const { rowCount } = await query(`INSERT INTO job_runs (job, run_on) VALUES ('daily', $1) ON CONFLICT DO NOTHING`, [today]);
  if (!rowCount) return null; // already done today
  const detail = { plansChecked: 0, plansClosed: 0, reminders: 0 };

  // plans whose period is over are completed
  const closed = await query(`UPDATE survival_plans SET status = 'completed', closed_at = now() WHERE status = 'active' AND end_date < $1`, [today]);
  detail.plansClosed = closed.rowCount ?? 0;

  // every active plan is recalculated and its alerts raised, even if the student did not open the app
  const { rows: plans } = await query<{ id: string; user_id: string }>(
    `SELECT p.id, p.user_id FROM survival_plans p JOIN users u ON u.id = p.user_id WHERE p.status = 'active' AND u.status = 'active'`);
  for (const p of plans) {
    try { await refreshAlerts(p.user_id, await loadPlan(p.user_id, p.id)); detail.plansChecked++; }
    catch (e) { console.error('[jobs] plan', p.id, (e as Error).message); }
  }

  // repayment reminders: due within two days, or overdue (once a day)
  const { rows: due } = await query<{ id: string; borrower_id: string; amount_cents: number; due_date: string; name: string; loan_id: string }>(
    `SELECT i.id, l.borrower_id, i.amount_cents, i.due_date, g.name, l.id AS loan_id
       FROM loan_instalments i JOIN loans l ON l.id = i.loan_id JOIN savings_groups g ON g.id = l.group_id
      WHERE l.status = 'disbursed' AND i.paid_at IS NULL AND i.due_date <= $2 AND (i.reminded_on IS NULL OR i.reminded_on < $1)`,
    [today, addDays(today, 2)]);
  for (const d of due) {
    const overdue = d.due_date < today;
    await raiseAlert(d.borrower_id, {
      type: 'REPAYMENT_DUE', severity: overdue ? 'WARNING' : 'INFO', subjectId: d.id, day: today,
      message: overdue
        ? `Your repayment of ${kes(Number(d.amount_cents))} to ${d.name} was due on ${d.due_date}. Repay from the Groups screen when you can.`
        : `Your repayment of ${kes(Number(d.amount_cents))} to ${d.name} is due on ${d.due_date}. It is already protected in your plan.`,
    });
    await query('UPDATE loan_instalments SET reminded_on = $2 WHERE id = $1', [d.id, today]);
    detail.reminders++;
  }
  await query(`UPDATE job_runs SET finished_at = now(), detail = $2 WHERE job = 'daily' AND run_on = $1`, [today, JSON.stringify(detail)]);
  return detail;
}

/** STK prompts expire on the phone after about a minute; after 15 minutes without a callback we stop waiting. */
export async function expireStalePayments() {
  const r = await query(
    `UPDATE payment_requests SET status = 'failed', result_desc = 'No answer from M-Pesa. Nothing was charged; you can try again.', completed_at = now()
      WHERE status = 'pending' AND kind IN ('contribution', 'repayment') AND created_at < now() - interval '15 minutes'`);
  return r.rowCount ?? 0;
}

let timer: NodeJS.Timeout | null = null;
export function startJobs() {
  if (timer) return;
  const tick = async () => {
    try {
      await dispatchDueAlerts();
      await expireStalePayments();
      await runDailyJob();
    } catch (e) { console.error('[jobs]', (e as Error).message); }
  };
  void tick();
  timer = setInterval(tick, 60_000);
  timer.unref();
}
export const stopJobs = () => { if (timer) clearInterval(timer); timer = null; };
