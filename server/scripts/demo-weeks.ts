/**
 * Demonstration data for weeks 1 to 4 of the dashboard. It takes the demo student's active survival plan
 * (wanjiku@pesaflex.test), moves it so that today is in week 4, and adds everyday spending for the days of
 * the plan that have none yet, and a lunch on days with no eating out. It changes nothing for any other
 * account and never adds the same kind of spending to a day twice, so it is safe to run more than once.
 * Usage (server folder):   npm run demo:weeks
 * On a production database it runs only with ALLOW_DEMO_DATA=yes, like the demo seed.
 */
import { env } from '../src/config/env.js';
import { inTransaction, pool } from '../src/db/pool.js';

const DEMO = 'wanjiku@pesaflex.test';
const DAYS_IN = 24;   // today becomes day 25 of the plan: week 4

if (env.isProd && process.env.ALLOW_DEMO_DATA !== 'yes') {
  console.error('This adds demonstration data. On a production database set ALLOW_DEMO_DATA=yes to run it.');
  process.exit(1);
}

const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Nairobi' }).format(new Date());
const shift = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const at = (day: string, hour: number) => new Date(Date.parse(`${day}T00:00:00Z`) + (hour - 3) * 3_600_000).toISOString(); // Nairobi time

const { rows: [user] } = await pool.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [DEMO]);
if (!user) { console.error(`No demo student ${DEMO}. Run the demo seed first.`); process.exit(1); }
const { rows: [plan] } = await pool.query<{ id: string; funding_event_id: string; start_date: string; end_date: string }>(
  `SELECT id, funding_event_id, to_char(start_date, 'YYYY-MM-DD') AS start_date, to_char(end_date, 'YYYY-MM-DD') AS end_date
     FROM survival_plans WHERE user_id = $1 AND status = 'active'`, [user.id]);
if (!plan) { console.error(`${DEMO} has no active plan. Run the demo seed first.`); process.exit(1); }
const { rows: cats } = await pool.query<{ id: string; slug: string }>('SELECT id, slug FROM categories');
const cat = (slug: string) => cats.find((c) => c.slug === slug)!.id;

const start = shift(today, -DAYS_IN);
let added = 0;
await inTransaction(async (c) => {
  if (plan.start_date > start) {   // move the plan (and its funding event) back, keeping its length
    const days = Math.round((Date.parse(plan.end_date) - Date.parse(plan.start_date)) / 86_400_000);
    await c.query('UPDATE survival_plans SET start_date = $2, end_date = $3 WHERE id = $1', [plan.id, start, shift(start, days)]);
    await c.query('UPDATE funding_events SET received_on = $2, period_end = $3 WHERE id = $1', [plan.funding_event_id, start, shift(start, days)]);
  }
  // everyday spending: lunch and outings (flexible money) plus food and fares (protected essentials)
  const lunch = [18000, 0, 22000, 15000, 0, 26000, 12000];
  for (let d = 0; d < DAYS_IN; d++) {
    const day = shift(start, d);
    const { rows: [n] } = await c.query<{ any: number; eating: number }>(
      `SELECT count(*)::int AS any, count(*) FILTER (WHERE category_id = $3)::int AS eating FROM transactions
        WHERE user_id = $1 AND type = 'expense' AND (occurred_at AT TIME ZONE 'Africa/Nairobi')::date = $2::date`, [user.id, day, cat('eating-out')]);
    const rows: [string, number, string, number][] = [];
    if (n!.any === 0) rows.push(['groceries', 15000 + (d % 5) * 1000, 'Food', 9], ['fare-matatu', 10000, 'Matatu', 8]);
    const weekFactor = [0.5, 1, 0.45, 1][Math.floor(d / 7)] ?? 1;   // some weeks under budget, one over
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
console.log(`Plan now runs ${start} onwards (today is day ${DAYS_IN + 1}, week 4). Added ${added} expenses.`);
await pool.end();
