/**
 * Seeding.
 *   npm run seed        production-safe: migrations, default categories, and the first super administrator
 *                       from SUPERADMIN_EMAIL / SUPERADMIN_NAME / SUPERADMIN_PASSWORD (never hard-coded).
 *   npm run seed:demo   development only: adds demo staff, students, transactions and support requests.
 */
import argon2 from 'argon2';
import { fileURLToPath } from 'node:url';
import { pool } from './pool.js';
import { migrate } from './migrate.js';
import { demoWeeks } from './demoWeeks.js';
import { env } from '../config/env.js';
import { createResetLink } from '../lib/accounts.js';
import { newToken } from '../lib/crypto.js';
import { hashPassword, passwordProblem } from '../lib/passwords.js';

/** [name, slug, icon, kind]: essentials are protected in a survival plan, flexible is day-to-day spending. */
export const DEFAULT_CATEGORIES = [
  ['Hostel / Rent', 'hostel-rent', 'home', 'essential'],
  ['Fare / Matatu', 'fare-matatu', 'bus', 'essential'],
  ['Groceries / Sukuma', 'groceries', 'basket', 'essential'],
  ['Airtime / Bundles', 'airtime-bundles', 'phone', 'essential'],
  ['Academic / Printing', 'academic-printing', 'book', 'essential'],
  ['Leisure', 'leisure', 'smile', 'flexible'],
  ['Eating Out', 'eating-out', 'utensils', 'flexible'],
  ['Personal Care', 'personal-care', 'sparkles', 'flexible'],
  ['Shopping', 'shopping', 'bag', 'flexible'],
  ['Other', 'other', 'dots', 'flexible'],
  ['Chama contribution', 'chama-contribution', 'users', 'essential'],
  ['Loan repayment', 'loan-repayment', 'repeat', 'essential'],
] as const;

/** Starter support directory from the SFSP design. Staff edit it under System Settings; check contacts before launch. */
export const DEFAULT_RESOURCES: [string, string, string, string | null, number | null, number | null][] = [
  ['USIU-Africa Financial Aid Office', 'FINANCIAL_AID', 'USIU-Africa', 'Student Affairs, main campus', -1.2193, 36.879],
  ['Higher Education Loans Board (HELB)', 'FINANCIAL_AID', 'Government of Kenya', 'www.helb.co.ke', -1.2864, 36.8172],
  ['USIU-Africa Counselling Centre', 'COUNSELLING', 'USIU-Africa', 'Student Affairs, main campus', -1.2196, 36.8794],
  ['Befrienders Kenya', 'COUNSELLING', 'Befrienders Kenya', 'www.befrienderskenya.org', null, null],
  ['Food Banking Kenya', 'FOOD_SUPPORT', 'Food Banking Kenya', 'www.foodbankingkenya.org', -1.3032, 36.8347],
  ['Kenya Red Cross emergency line', 'EMERGENCY', 'Kenya Red Cross Society', '1199', null, null],
  ['Police and ambulance', 'EMERGENCY', 'National emergency services', '999', null, null],
];

/** Creates the first super administrator if none exists. Password from the environment, or a one-time invite link. */
export async function bootstrapSuperAdmin() {
  const { rows: [existing] } = await pool.query(`SELECT 1 FROM users WHERE role = 'super_admin' AND status = 'active' LIMIT 1`);
  if (existing) return 'exists';
  const email = process.env.SUPERADMIN_EMAIL?.trim().toLowerCase();
  const name = process.env.SUPERADMIN_NAME?.trim() || 'Super Administrator';
  if (!email) {
    console.warn('No super administrator yet. Set SUPERADMIN_EMAIL (and optionally SUPERADMIN_PASSWORD) and run `npm run seed` again.');
    return 'skipped';
  }
  const pw = process.env.SUPERADMIN_PASSWORD;
  if (pw) {
    const problem = passwordProblem(pw, { minLength: 12, email, name });
    if (problem) throw new Error(`SUPERADMIN_PASSWORD rejected: ${problem}`);
  }
  const { rows: [u] } = await pool.query<{ id: string }>(
    `INSERT INTO users (email, password_hash, full_name, role, password_changed_at)
     VALUES ($1, $2, $3, 'super_admin', $4)
     ON CONFLICT (email) DO UPDATE SET role = 'super_admin', status = 'active' RETURNING id`,
    [email, await hashPassword(pw ?? newToken()), name, pw ? new Date() : null]);
  if (!pw) {
    const link = await createResetLink(u!.id, 'invite', 'staff', null);
    console.log(`\nSuper administrator ${email} created. Set the password once, within 72 hours, at:\n${link}\n`);
  } else {
    console.log(`Super administrator ${email} created. Remove SUPERADMIN_PASSWORD from the environment now.`);
  }
  return 'created';
}

export async function seed({ demo = false } = {}) {
  await migrate();
  for (const [i, [name, slug, icon, kind]] of DEFAULT_CATEGORIES.entries()) {
    await pool.query(
      `INSERT INTO categories (name, slug, icon, sort_order, kind) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (slug) DO NOTHING`, [name, slug, icon, (i + 1) * 10, kind]);
  }
  for (const [name, type, institution, contact, lat, lng] of DEFAULT_RESOURCES) {
    await pool.query(
      `INSERT INTO support_resources (name, type, institution, contact, latitude, longitude) VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (lower(name)) DO NOTHING`, [name, type, institution, contact, lat, lng]);
  }
  if (!demo) {
    await bootstrapSuperAdmin();
    // on a demonstration server, keep the demo student's weeks 1 to 4 filled in up to today on every start
    if (process.env.ALLOW_DEMO_DATA === 'yes') console.log(await demoWeeks());
    return;
  }
  // a live server only gets demo data when it is explicitly a demonstration server
  if (env.isProd && process.env.ALLOW_DEMO_DATA !== 'yes') {
    throw new Error('Demo data is not loaded in production. Set ALLOW_DEMO_DATA=yes only on a demonstration server.');
  }
  const { rows: [tipCount] } = await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM tips');
  if (tipCount!.n === 0) {
    await pool.query(`INSERT INTO tips (title, body, is_published) VALUES
      ('Pay hostel first, the day HELB lands', 'Send rent before anything else when the disbursement arrives. What is left is your real budget for the semester.', true),
      ('Share a gas refill with your roommates', 'Splitting a 6 kg refill three ways costs less than eating at the mess every evening.', true),
      ('Buy data bundles weekly, not daily', 'Daily bundles cost more per GB. A weekly bundle bought on Monday usually lasts to Sunday for coursework and WhatsApp.', true),
      ('Print at the library before 10 am', 'Queues are shorter and many campus printers charge less per page in the morning.', false)`);
  }
  const hash = await argon2.hash('Passw0rd!demo', { type: argon2.argon2id });
  const users = [
    ['super@pesaflex.test', 'Daniel Mwangi', 'super_admin', null, null],
    ['admin@pesaflex.test', 'Amina Admin', 'admin', null, null],
    ['support@pesaflex.test', 'Faith Njeri', 'support', null, null],
    ['wanjiku@pesaflex.test', 'Wanjiku Kamau', 'student', 'University of Nairobi', '+254712345678'],
    ['otieno@pesaflex.test', 'Brian Otieno', 'student', 'USIU-Africa', '+254798765432'],
  ];
  for (const [email, name, role, uni, phone] of users) {
    await pool.query(
      `INSERT INTO users (email, password_hash, full_name, role, university, phone, password_changed_at)
       VALUES ($1,$2,$3,$4::user_role,$5,$6, now())
       ON CONFLICT (email) DO UPDATE SET phone = coalesce(users.phone, EXCLUDED.phone),
         password_changed_at = coalesce(users.password_changed_at, now())`, [email, hash, name, role, uni, phone]);
  }
  const { rows: [stu] } = await pool.query<{ id: string }>(`SELECT id FROM users WHERE email='wanjiku@pesaflex.test'`);
  const { rows: cats } = await pool.query<{ id: string; slug: string }>(`SELECT id, slug FROM categories`);
  const cat = (s: string) => cats.find((c) => c.slug === s)!.id;
  const now = new Date();
  const month = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Nairobi', year: 'numeric', month: '2-digit' }).format(now);
  const budget: Record<string, number> = {
    'hostel-rent': 8000, 'fare-matatu': 2400, groceries: 4500, 'airtime-bundles': 1000, 'academic-printing': 800, leisure: 1500,
  };
  for (const [slug, kes] of Object.entries(budget)) {
    await pool.query(
      `INSERT INTO budget_allocations (user_id, month, category_id, amount_cents) VALUES ($1,$2,$3,$4)
       ON CONFLICT (user_id, month, category_id) DO UPDATE SET amount_cents = EXCLUDED.amount_cents`,
      [stu!.id, month, cat(slug), kes * 100]);
  }
  const { rows: [cntTx] } = await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM transactions WHERE user_id=$1`, [stu!.id]);
  if (cntTx!.n === 0) {
    const [y, m] = month.split('-').map(Number) as [number, number];
    const at = (day: number, h = 10) => new Date(Date.UTC(y, m - 1, day, h - 3)).toISOString();
    const today = Math.min(now.getUTCDate(), 28);
    await pool.query(
      `INSERT INTO transactions (user_id, type, amount_cents, tag, note, occurred_at) VALUES
       ($1,'income',1500000,'HELB_DISBURSEMENT','HELB loan',$2),
       ($1,'income',500000,'PARENT_ALLOWANCE','From Mum',$3)`, [stu!.id, at(1), at(2)]);
    await pool.query(`INSERT INTO transactions (user_id, type, amount_cents, category_id, tag, note, occurred_at) VALUES ($1,'expense',800000,$2,'MPESA','Hostel',$3)`,
      [stu!.id, cat('hostel-rent'), at(1, 12)]);
    const daily: [string, number][] = [['fare-matatu', 100], ['groceries', 180], ['airtime-bundles', 50]];
    for (let d = 1; d <= today; d++) {
      for (const [slug, kes] of daily) {
        if (slug === 'airtime-bundles' && d % 3) continue;
        const jitter = 0.7 + ((d * 37 + slug.length * 11) % 60) / 100;
        await pool.query(`INSERT INTO transactions (user_id, type, amount_cents, category_id, tag, occurred_at) VALUES ($1,'expense',$2,$3,'MANUAL',$4)`,
          [stu!.id, Math.round(kes * jitter) * 100, cat(slug), at(d, 9 + (d % 8))]);
      }
      if (d % 6 === 0) await pool.query(`INSERT INTO transactions (user_id, type, amount_cents, category_id, tag, occurred_at) VALUES ($1,'expense',$2,$3,'MPESA',$4)`, [stu!.id, 45000, cat('leisure'), at(d, 19)]);
      if (d % 9 === 0) await pool.query(`INSERT INTO transactions (user_id, type, amount_cents, category_id, tag, occurred_at) VALUES ($1,'expense',$2,$3,'MANUAL',$4)`, [stu!.id, 25000, cat('academic-printing'), at(d, 14)]);
    }
    await pool.query(`INSERT INTO savings (user_id, amount_cents) VALUES ($1, 320000) ON CONFLICT (user_id) DO NOTHING`, [stu!.id]);
  }
  // growth history: students who joined in earlier months
  const { rows: [cntDemo] } = await pool.query<{ c: number }>(`SELECT count(*)::int AS c FROM users WHERE email LIKE 'demo%@pesaflex.test'`);
  if (cntDemo!.c === 0) {
    for (let k = 11; k >= 1; k--) {
      const joined = 6 + ((12 - k) * 5) + ((k * 7) % 9);
      for (let j = 0; j < joined; j++) {
        const created = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - k, 1 + (j % 27)));
        await pool.query(`INSERT INTO users (email, password_hash, full_name, created_at, last_login_at) VALUES ($1,$2,$3,$4,$4)`,
          [`demo${k}-${j}@pesaflex.test`, hash, `Demo Student ${k}-${j}`, created]);
      }
    }
    await pool.query(`UPDATE users SET flagged_at = now(), flag_reason = 'Repeated failed logins from new device' WHERE email = 'demo3-1@pesaflex.test'`);
    // about two in three demo students keep a budget plan each month after they join
    await pool.query(`
      INSERT INTO budget_allocations (user_id, month, category_id, amount_cents)
      SELECT u.id, to_char(m, 'YYYY-MM'), (SELECT id FROM categories WHERE slug = 'groceries'), 400000
        FROM users u
        CROSS JOIN LATERAL generate_series(date_trunc('month', u.created_at), date_trunc('month', now()), interval '1 month') m
       WHERE u.email LIKE 'demo%@pesaflex.test' AND (hashtext(u.email || m::text) % 3) <> 0
      ON CONFLICT DO NOTHING`);
  }
  await demoHistory();
  await demoSurvivalPlan(stu!.id, cat);
  await demoGroup(stu!.id, hash, cat);
  console.log(await demoWeeks());
  if (env.isProd) await lockDemoStaff();
}

/**
 * On a public demonstration server the demo staff accounts would be a back door, because their password is
 * published in the README and the report. Give them a random password nobody knows; the real super
 * administrator (SUPERADMIN_EMAIL) is not touched. Demo students keep the demo password for demonstrations.
 */
async function lockDemoStaff() {
  const { rowCount } = await pool.query(
    `UPDATE users SET password_hash = $1 WHERE email LIKE '%@pesaflex.test' AND role <> 'student'`,
    [await hashPassword(newToken())]);
  if (rowCount) console.log(`Demo staff accounts locked (${rowCount}); sign in to the admin portal with your own account.`);
}

/** Wanjiku gets the survival plan from the wireframes: KSh 45,000 HELB money over 60 days, a week in. */
async function demoSurvivalPlan(userId: string, cat: (slug: string) => string) {
  const { rowCount } = await pool.query('SELECT 1 FROM survival_plans WHERE user_id = $1', [userId]);
  if (rowCount) return;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Nairobi' }).format(new Date());
  const shift = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  // a week of history, but after the 1st of the month so the hostel payment already logged is not counted twice
  const monthStart2 = `${today.slice(0, 8)}02`;
  const start = shift(today, -6) > monthStart2 ? shift(today, -6) : (today >= monthStart2 ? monthStart2 : today);
  const end = shift(start, 59);
  const { rows: [f] } = await pool.query<{ id: string }>(
    `INSERT INTO funding_events (user_id, source, amount_cents, received_on, period_end, note) VALUES ($1,'HELB_LOAN',4500000,$2,$3,'Semester upkeep') RETURNING id`,
    [userId, start, end]);
  // E = 28,000; B = 10% of 17,000 = 1,700; G = 1,500; X = 13,800; daily = 13,800 / 60 = 230
  const { rows: [p] } = await pool.query<{ id: string }>(
    `INSERT INTO survival_plans (user_id, funding_event_id, start_date, end_date, funding_cents, essentials_cents, buffer_cents, goals_cents,
                                 flexible_cents, daily_limit_cents, buffer_percent)
     VALUES ($1,$2,$3,$4,4500000,2800000,170000,150000,1380000,23000,10) RETURNING id`, [userId, f!.id, start, end]);
  const essentials: [string, number, string | null, string | null, boolean][] = [
    ['Rent (hostel)', 1200000, 'hostel-rent', shift(today, 3), false],
    ['Transport pass', 300000, 'fare-matatu', null, true],
    ['Course materials', 250000, 'academic-printing', null, false],
    ['Data bundles', 150000, 'airtime-bundles', shift(today, 12), false],
    ['Food basics', 900000, 'groceries', null, false],
  ];
  for (const [i, [name, amount, slug, due, paid]] of essentials.entries()) {
    await pool.query(
      `INSERT INTO plan_essentials (plan_id, name, amount_cents, category_id, due_date, is_paid, paid_at, sort_order)
       VALUES ($1,$2,$3,$4,$5,$6,CASE WHEN $6 THEN now() END,$7)`, [p!.id, name, amount, slug ? cat(slug) : null, due, paid, i]);
  }
  const { rows: [laptop] } = await pool.query<{ id: string }>(
    `INSERT INTO savings_goals (user_id, name, target_cents, deadline) VALUES ($1,'Laptop fund',4000000,$2) RETURNING id`, [userId, shift(today, 150)]);
  await pool.query(`INSERT INTO goal_deposits (goal_id, amount_cents, source, plan_id) VALUES ($1,150000,'plan',$2)`, [laptop!.id, p!.id]);
  const { rows: [emergency] } = await pool.query<{ id: string }>(
    `INSERT INTO savings_goals (user_id, name, target_cents) VALUES ($1,'Emergency fund',500000) RETURNING id`, [userId]);
  await pool.query(`INSERT INTO goal_deposits (goal_id, amount_cents) VALUES ($1, 80000)`, [emergency!.id]);
}

/**
 * Demo chama for the group savings and lending screens (WF-10 to WF-12): "Hostel B Chama", eight
 * members, KSh 500 a week, a 2% loan fee. Past contributions are recorded as simulated M-Pesa
 * payments (marked simulated, so nobody mistakes them for real money). Wanjiku has not yet paid
 * this week, and Brian O. has asked for a KSh 1,000 loan that is waiting for her vote.
 */
async function demoGroup(wanjikuId: string, hash: string, cat: (slug: string) => string) {
  const { rowCount } = await pool.query(`SELECT 1 FROM savings_groups WHERE join_code = 'HB7K2Q'`);
  if (rowCount) return;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Nairobi' }).format(new Date());
  const shift = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  const members: [string, string, string][] = [
    ['jane@pesaflex.test', 'Jane Wairimu', '+254711000001'], ['brian@pesaflex.test', 'Brian Odhiambo', '+254711000002'],
    ['amina@pesaflex.test', 'Amina Hassan', '+254711000003'], ['kevin.mutua@pesaflex.test', 'Kevin Mutua', '+254711000004'],
    ['faith@pesaflex.test', 'Faith Achieng', '+254711000005'], ['peter@pesaflex.test', 'Peter Kariuki', '+254711000006'],
    ['mercy@pesaflex.test', 'Mercy Naliaka', '+254711000007'],
  ];
  const ids: string[] = [wanjikuId];
  for (const [email, name, phone] of members) {
    const { rows: [u] } = await pool.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, full_name, role, university, phone, password_changed_at, consent_at)
       VALUES ($1, $2, $3, 'student', 'University of Nairobi', $4, now(), now())
       ON CONFLICT (email) DO UPDATE SET full_name = EXCLUDED.full_name RETURNING id`, [email, hash, name, phone]);
    ids.push(u!.id);
  }
  const startsOn = shift(today, -21); // this is week 4
  const { rows: [g] } = await pool.query<{ id: string }>(
    `INSERT INTO savings_groups (name, join_code, contribution_cents, frequency, loan_fee_percent, starts_on, created_by)
     VALUES ('Hostel B Chama', 'HB7K2Q', 50000, 'weekly', 2, $1, $2) RETURNING id`, [startsOn, ids[1]]);
  // payout order: Jane, Brian, Wanjiku, Amina (this week), Kevin, Faith, Peter, Mercy
  const order = [ids[1], ids[2], ids[0], ids[3], ids[4], ids[5], ids[6], ids[7]] as string[];
  for (const [i, id] of order.entries()) {
    await pool.query(`INSERT INTO group_members (group_id, user_id, role, payout_position, joined_at) VALUES ($1, $2, $3, $4, $5)`,
      [g!.id, id, i === 0 ? 'chair' : 'member', i + 1, `${startsOn}T08:00:00+03:00`]);
  }
  const pay = async (userId: string, kind: 'contribution' | 'group_payout', cycle: number, day: string, amount = 50000) => {
    const at = `${day}T${kind === 'contribution' ? '18' : '20'}:00:00+03:00`;
    const receipt = `S${cycle}${kind === 'contribution' ? 'C' : 'P'}${userId.replace(/-/g, '').slice(0, 7).toUpperCase()}`;
    const { rows: [t] } = await pool.query<{ id: string }>(
      `INSERT INTO transactions (user_id, type, amount_cents, category_id, tag, note, occurred_at, source)
       VALUES ($1, $2, $3, $4, 'MPESA', $5, $6, 'provider') RETURNING id`,
      [userId, kind === 'contribution' ? 'expense' : 'income', amount, kind === 'contribution' ? cat('chama-contribution') : null,
       kind === 'contribution' ? 'Contribution to Hostel B Chama' : 'Payout from Hostel B Chama', at]);
    const { rows: [p] } = await pool.query<{ id: string }>(
      `INSERT INTO payment_requests (kind, user_id, group_id, amount_cents, phone, status, provider_ref, mpesa_receipt, result_code, result_desc, simulated, transaction_id, created_at, completed_at)
       SELECT $1, $2, $3, $4, phone, 'success', $5, $6, 0, 'Demo data (simulated)', true, $7, $8, $8 FROM users WHERE id = $2 RETURNING id`,
      [kind, userId, g!.id, amount, `DEMO_${receipt}_${kind}`, receipt, t!.id, at]);
    await pool.query(`INSERT INTO group_ledger (group_id, user_id, kind, amount_cents, cycle_no, payment_id, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [g!.id, userId, kind === 'contribution' ? 'contribution' : 'payout', amount, cycle, p!.id, at]);
  };
  for (let cycle = 1; cycle <= 4; cycle++) {
    const day = shift(startsOn, (cycle - 1) * 7);
    for (const id of order) {
      if (cycle === 4 && (id === ids[0] || id === ids[3] || id === ids[6] || id === ids[7])) continue; // not yet paid this week
      await pay(id, 'contribution', cycle, cycle === 4 ? today : day);
    }
  }
  // the first two weeks were paid out (Jane, then Brian); the group keeps the rest as its loan pool
  await pay(order[0]!, 'group_payout', 1, shift(startsOn, 6), 400000);
  await pay(order[1]!, 'group_payout', 2, shift(startsOn, 13), 400000);
  // Brian asks for KSh 1,000 to cover a rent gap; Jane and Kevin have approved, Wanjiku has not voted yet
  const { rows: [loan] } = await pool.query<{ id: string }>(
    `INSERT INTO loans (group_id, borrower_id, principal_cents, fee_cents, purpose, votes_needed, requested_at)
     VALUES ($1, $2, 100000, 2000, 'RENT_GAP', 5, now() - interval '3 hours') RETURNING id`, [g!.id, ids[2]]);
  await pool.query(`INSERT INTO loan_instalments (loan_id, seq, due_date, amount_cents) VALUES ($1, 1, $2, 102000)`, [loan!.id, shift(today, 14)]);
  for (const v of [ids[2], ids[1], ids[4]]) await pool.query('INSERT INTO loan_votes (loan_id, voter_id, approve) VALUES ($1, $2, true)', [loan!.id, v]);
}

/**
 * Demo history for the admin portal: demo students record income and spending over the past
 * months, keep plans, sign in on various days and open a few support requests. Development only.
 */
async function demoHistory() {
  const { rows: [done] } = await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM transactions t JOIN users u ON u.id = t.user_id WHERE u.email LIKE 'demo%'`);
  if (done!.n > 0) return;
  // income: HELB at semester start, monthly allowance, occasional side hustle
  await pool.query(`
    INSERT INTO transactions (user_id, type, amount_cents, tag, note, occurred_at, source)
    SELECT u.id, 'income', amt, tag, note, ts, src FROM users u
    CROSS JOIN LATERAL generate_series(date_trunc('month', u.created_at), date_trunc('month', now()), interval '1 month') m
    CROSS JOIN LATERAL (VALUES
      ((400000 + (hashtext(u.email || m::text) & 7) * 50000), 'PARENT_ALLOWANCE', 'Allowance', m + interval '2 days 9 hours', 'mpesa_sms'),
      (CASE WHEN extract(month FROM m) IN (1, 5, 9) THEN 1500000 ELSE 0 END, 'HELB_DISBURSEMENT', 'HELB', m + interval '6 days 11 hours', 'manual'),
      (CASE WHEN hashtext(u.email || m::text) % 4 = 0 THEN 150000 ELSE 0 END, 'SIDE_HUSTLE', 'Weekend gig', m + interval '15 days 18 hours', 'mpesa_sms')
    ) v(amt, tag, note, ts, src)
    WHERE u.email LIKE 'demo%@pesaflex.test' AND v.amt > 0 AND v.ts < now() AND v.ts >= u.created_at`);
  // spending: a handful of entries per student per week across the default categories
  await pool.query(`
    INSERT INTO transactions (user_id, type, amount_cents, category_id, tag, occurred_at, source)
    SELECT u.id, 'expense', (c.base * (60 + abs(hashtext(u.email || d::text || c.slug)) % 90))::bigint, c.id,
           CASE WHEN abs(hashtext(c.slug || d::text)) % 3 = 0 THEN 'MPESA' ELSE 'MANUAL' END,
           d + make_interval(hours => 8 + abs(hashtext(u.email || d::text)) % 12),
           CASE WHEN abs(hashtext(c.slug || d::text)) % 3 = 0 THEN 'mpesa_sms' ELSE 'manual' END
      FROM users u
      CROSS JOIN LATERAL generate_series(date_trunc('day', u.created_at), now() - interval '1 day', interval '2 days') d
      JOIN (SELECT id, slug, CASE slug WHEN 'fare-matatu' THEN 150 WHEN 'groceries' THEN 250 WHEN 'airtime-bundles' THEN 80
                                       WHEN 'academic-printing' THEN 60 WHEN 'leisure' THEN 300 ELSE 0 END AS base
              FROM categories WHERE slug <> 'hostel-rent') c ON c.base > 0
     WHERE u.email LIKE 'demo%@pesaflex.test' AND abs(hashtext(u.email || d::text || c.slug)) % 5 < 2`);
  // days each demo student used the app, matching their records
  await pool.query(`
    INSERT INTO user_activity_days (user_id, day)
    SELECT DISTINCT user_id, (occurred_at AT TIME ZONE 'Africa/Nairobi')::date FROM transactions t
      JOIN users u ON u.id = t.user_id WHERE u.email LIKE 'demo%' ON CONFLICT DO NOTHING`);
  await pool.query(`UPDATE users u SET last_login_at = (SELECT max(day)::timestamp + interval '9 hours' FROM user_activity_days a WHERE a.user_id = u.id) WHERE u.email LIKE 'demo%'`);
  // support requests with real threads
  const tickets: [string, string, string, string, string][] = [
    ['wanjiku@pesaflex.test', 'M-Pesa SMS import read the wrong amount', 'transactions', 'open', 'I pasted a message for Ksh 1,250 and it saved 125. Can you check?'],
    ['otieno@pesaflex.test', 'How do I change my monthly budget?', 'budgeting', 'waiting_on_student', 'I want to move money from Leisure to Groceries for November.'],
    ['demo2-3@pesaflex.test', 'Locked out after forgetting password', 'account', 'in_progress', 'The reset email did not arrive on my student email.'],
    ['demo1-7@pesaflex.test', 'App is slow on my phone', 'technical', 'resolved', 'The dashboard takes long to load on Safaricom data.'],
    ['demo4-2@pesaflex.test', 'Charged twice for hostel entry', 'complaint', 'open', 'My hostel payment shows twice in October.'],
  ];
  const { rows: [sup] } = await pool.query<{ id: string }>(`SELECT id FROM users WHERE email = 'support@pesaflex.test'`);
  for (const [i, [email, subject, category, status, body]] of tickets.entries()) {
    const { rows: [u] } = await pool.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [email]);
    if (!u) continue;
    const { rows: [t] } = await pool.query<{ id: string }>(
      `INSERT INTO support_tickets (user_id, subject, category, status, priority, assigned_to, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, now() - make_interval(hours => $7), now() - make_interval(hours => $8)) RETURNING id`,
      [u.id, subject, category, status, category === 'complaint' ? 'high' : 'normal', status === 'open' ? null : sup!.id, 30 + i * 20, 2 + i * 5]);
    await pool.query(`INSERT INTO support_messages (ticket_id, author_id, from_staff, body, created_at) VALUES ($1, $2, false, $3, now() - make_interval(hours => $4))`,
      [t!.id, u.id, body, 30 + i * 20]);
    if (status !== 'open') {
      await pool.query(`INSERT INTO support_messages (ticket_id, author_id, from_staff, body, created_at) VALUES ($1, $2, true, $3, now() - make_interval(hours => $4))`,
        [t!.id, sup!.id, status === 'resolved' ? 'We have made the dashboard lighter. Please update the app and tell us if it is still slow.' : 'Thanks, we are looking into this.', 2 + i * 5]);
    }
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const demo = process.argv.includes('--demo');
  seed({ demo }).then(() => { console.log(demo ? 'seeded with demo data' : 'seeded'); return pool.end(); })
    .catch((e) => { console.error(e.message); process.exit(1); });
}
