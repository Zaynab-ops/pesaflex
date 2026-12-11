/**
 * Demonstration data for weeks 1 to 4 of the student dashboard. It takes the demo student's active survival plan
 * (wanjiku@pesaflex.test), moves it back so that today is in week 4 (day 25), and adds everyday spending for every
 * day of the plan up to yesterday that has none yet, plus a lunch on days with no eating out. It changes nothing for
 * any other account and never adds the same kind of spending to a day twice, so it is safe to run on every start:
 * later runs only fill the days that have passed since.
 */
import { inTransaction, pool } from './pool.js';

const DEMO = 'wanjiku@pesaflex.test';
const DAYS_IN = 24;   // when the plan is first moved, today becomes day 25: week 4

const DAY = 86_400_000;
const shift = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const at = (day: string, hour: number) => new Date(Date.parse(`${day}T00:00:00Z`) + (hour - 3) * 3_600_000).toISOString(); // Nairobi time

export async function demoWeeks(): Promise<string> {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Nairobi' }).format(new Date());
  const { rows: [user] } = await pool.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [DEMO]);
  if (!user) return `No demo student ${DEMO}: run the demo seed first.`;
  const { rows: [plan] } = await pool.query<{ id: string; funding_event_id: string; start_date: string; end_date: string }>(
    `SELECT id, funding_event_id, to_char(start_date, 'YYYY-MM-DD') AS start_date, to_char(end_date, 'YYYY-MM-DD') AS end_date
       FROM survival_plans WHERE user_id = $1 AND status = 'active'`, [user.id]);
  if (!plan) return `${DEMO} has no active plan: run the demo seed first.`;
  const { rows: cats } = await pool.query<{ id: string; slug: string }>('SELECT id, slug FROM categories');
  const cat = (slug: string) => cats.find((c) => c.slug === slug)!.id;

  let start = plan.start_date;
  let added = 0;
  await inTransaction(async (c) => {
    const target = shift(today, -DAYS_IN);
    if (start > target) {   // move the plan (and its funding event) back, keeping its length
      const days = Math.round((Date.parse(plan.end_date) - Date.parse(plan.start_date)) / DAY);
      await c.query('UPDATE survival_plans SET start_date = $2, end_date = $3 WHERE id = $1', [plan.id, target, shift(target, days)]);
      await c.query('UPDATE funding_events SET received_on = $2, period_end = $3 WHERE id = $1', [plan.funding_event_id, target, shift(target, days)]);
      start = target;
    }
    // everyday spending up to yesterday: lunch and outings (flexible money) plus food and fares (protected essentials)
    const lunch = [18000, 0, 22000, 15000, 0, 26000, 12000];
    const daysSoFar = Math.round((Date.parse(today) - Date.parse(start)) / DAY);
    for (let d = 0; d < daysSoFar; d++) {
      const day = shift(start, d);
      const { rows: [n] } = await c.query<{ any: number; eating: number }>(
        `SELECT count(*)::int AS any, count(*) FILTER (WHERE category_id = $3)::int AS eating FROM transactions
          WHERE user_id = $1 AND type = 'expense' AND (occurred_at AT TIME ZONE 'Africa/Nairobi')::date = $2::date`, [user.id, day, cat('eating-out')]);
      const rows: [string, number, string, number][] = [];
      if (n!.any === 0) rows.push(['groceries', 15000 + (d % 5) * 1000, 'Food', 9], ['fare-matatu', 10000, 'Matatu', 8]);
      const weekFactor = [0.5, 1, 0.45, 1][Math.floor(d / 7)] ?? 0.8;   // some weeks under budget, one over
      if (n!.eating === 0 && lunch[d % 7]) rows.push(['eating-out', Math.round((lunch[d % 7]! * weekFactor) / 1000) * 1000, 'Lunch', 13]);
      if (n!.any === 0 && d % 6 === 5) rows.push(['leisure', 45000, 'Weekend outing', 19]);
      if (n!.any === 0 && d % 9 === 4) rows.push(['academic-printing', 25000, 'Printing', 15]);
      for (const [slug, cents, note, hour] of rows) {
        await c.query(
          `INSERT INTO transactions (user_id, type, amount_cents, category_id, tag, note, occurred_at)
           VALUES ($1, 'expense', $2, $3, 'MANUAL', $4, $5)`, [user.id, cents, cat(slug), note, at(day, hour)]);
        added++;
      }
    }
  });
  const dayNo = Math.round((Date.parse(today) - Date.parse(start)) / DAY) + 1;
  return `Demo weeks: plan runs from ${start} (today is day ${dayNo}, week ${Math.ceil(dayNo / 7)}). Added ${added} expenses.`;
}
