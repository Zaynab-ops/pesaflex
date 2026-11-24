import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { pool } from '../src/db/pool.js';
import { seed } from '../src/db/seed.js';
import { clearSettingsCache } from '../src/lib/settings.js';
import { buildPlan, planStatus } from '../src/lib/survival.js';
import { nairobiDate } from '../src/lib/time.js';

const app = createApp();
const H = { 'X-Requested-With': 'pesaflex-web', Origin: 'http://localhost:5173' };
const PW = 'Passw0rd!demo';
type Cookies = string[];
const login = async (path: string, email: string) => {
  const res = await request(app).post(path).set(H).send({ email, password: PW });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.headers['set-cookie'] as unknown as Cookies;
};
const get = (url: string, c: Cookies) => request(app).get(url).set('Cookie', c);
const send = (method: 'post' | 'patch' | 'put' | 'delete', url: string, c: Cookies, body: unknown = {}) =>
  request(app)[method](url).set(H).set('Cookie', c).send(body as object);
const shift = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

let otieno: Cookies, wanjiku: Cookies, admin: Cookies, superC: Cookies, support: Cookies;
const today = nairobiDate();

beforeAll(async () => {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await seed({ demo: true });
  clearSettingsCache();
  otieno = await login('/api/auth/login', 'otieno@pesaflex.test');
  wanjiku = await login('/api/auth/login', 'wanjiku@pesaflex.test');
  admin = await login('/api/admin/auth/login', 'admin@pesaflex.test');
  superC = await login('/api/admin/auth/login', 'super@pesaflex.test');
  support = await login('/api/admin/auth/login', 'support@pesaflex.test');
});
afterAll(() => pool.end());

describe('survival engine (worked examples from the SFSP design)', () => {
  it('KSh 45,000 over 60 days with KSh 28,000 essentials and a KSh 1,500 goal gives KSh 230 a day', () => {
    const p = buildPlan({ fundingCents: 4_500_000, essentialsCents: 2_800_000, goalsCents: 150_000, bufferPercent: 10, startDate: '2026-11-11', endDate: '2027-01-09' });
    expect(p.planningDays).toBe(60);
    expect(p.totals).toMatchObject({ bufferCents: 170_000, flexibleCents: 1_380_000 });
    expect(p.dailyLimitCents).toBe(23_000);
    expect(p.envelopes).toHaveLength(9);
    expect(p.envelopes.reduce((s, e) => s + e.allocatedCents, 0)).toBe(1_380_000);
    expect(p.envelopes[0]).toMatchObject({ allocatedCents: 161_000, days: 7 });
    expect(p.envelopes.at(-1)).toMatchObject({ days: 4, allocatedCents: 1_380_000 - 8 * 161_000 });
  });
  it('refuses essentials above the money available, and goals above what is left', () => {
    expect(() => buildPlan({ fundingCents: 100, essentialsCents: 200, goalsCents: 0, bufferPercent: 10, startDate: '2026-01-01', endDate: '2026-01-10' })).toThrow(/essentials cost more/);
    expect(() => buildPlan({ fundingCents: 10_000, essentialsCents: 0, goalsCents: 9_500, bufferPercent: 10, startDate: '2026-01-01', endDate: '2026-01-10' })).toThrow(/too high/);
  });
  it('lowers today’s limit after overspending and warns when the money runs out early', () => {
    const base = { startDate: '2026-11-01', endDate: '2026-11-30', flexibleCents: 300_000, dailyLimitCents: 10_000, thresholds: { overspendWarningPercent: 80, criticalRunwayDays: 7 } };
    const calm = planStatus({ ...base, today: '2026-11-03', expenses: [] });
    expect(calm).toMatchObject({ safeToSpendCents: Math.floor(300_000 / 28), runwayDays: null, level: 'ON_TRACK', dayNo: 3, daysLeft: 28 });
    const heavy = planStatus({ ...base, today: '2026-11-03', expenses: [{ day: '2026-11-01', amountCents: 60_000 }, { day: '2026-11-02', amountCents: 60_000 }] });
    expect(heavy.safeToSpendCents).toBe(Math.floor((300_000 - 120_000) / 28));
    expect(heavy).toMatchObject({ runwayDays: 4, runsOutEarly: true, level: 'CRITICAL' }); // 4 days left at this pace, under the 7-day line
    const over = planStatus({ ...base, today: '2026-11-03', expenses: [{ day: '2026-11-01', amountCents: 80_000 }] });
    expect(over).toMatchObject({ runwayDays: 8, runsOutEarly: true, level: 'OVER' }); // week 1's envelope (70,000) is exceeded
    const broke = planStatus({ ...base, today: '2026-11-03', expenses: [{ day: '2026-11-02', amountCents: 300_000 }] });
    expect(broke.level).toBe('CRITICAL');
  });
});

describe('funding, plan preview and creation', () => {
  let fundingId: string;
  let planId: string;
  it('records a funding event and previews the plan', async () => {
    const f = await send('post', '/api/student/funding', otieno, { source: 'HELB_LOAN', amountCents: 4_500_000, receivedOn: today, periodEnd: shift(today, 59), note: 'Semester upkeep' });
    expect(f.status, JSON.stringify(f.body)).toBe(201);
    fundingId = f.body.fundingEvent.id;
    const p = await send('post', '/api/student/plans/preview', otieno, { fundingId, essentials: [{ name: 'Rent (hostel)', amountCents: 1_200_000, dueDate: shift(today, 3) }], goalContributions: [] });
    expect(p.status, JSON.stringify(p.body)).toBe(200);
    expect(p.body.preview).toMatchObject({ planningDays: 60, bufferPercent: 10, totals: { essentialsCents: 1_200_000, bufferCents: 330_000 } });
  });
  it('rejects a period that has already ended and a due date outside the plan', async () => {
    const f = await send('post', '/api/student/funding', otieno, { source: 'FAMILY', amountCents: 100_000, receivedOn: shift(today, -20), periodEnd: shift(today, -1) });
    expect(f.status).toBe(400);
    const p = await send('post', '/api/student/plans/preview', otieno, { fundingId, essentials: [{ name: 'Fees', amountCents: 1000, dueDate: shift(today, 90) }], goalContributions: [] });
    expect(p.status).toBe(400);
    expect(p.body.error.message).toMatch(/outside the plan period/);
  });
  it('creates the plan, records the money as income, and reserves goal money', async () => {
    const g = await send('post', '/api/student/goals', otieno, { name: 'Laptop fund', targetCents: 4_000_000 });
    expect(g.status).toBe(201);
    const res = await send('post', '/api/student/plans', otieno, {
      fundingId, essentials: [{ name: 'Rent (hostel)', amountCents: 1_200_000, dueDate: shift(today, 2) }, { name: 'Transport pass', amountCents: 300_000 }],
      goalContributions: [{ goalId: g.body.goal.id, amountCents: 150_000 }],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    planId = res.body.plan.id;
    expect(res.body.plan.status_).toMatchObject({ dayNo: 1, daysLeft: 60, level: 'ON_TRACK' });
    const goals = await get('/api/student/goals', otieno);
    expect(goals.body.goals[0]).toMatchObject({ savedCents: 150_000, percent: 4 });
    const { rows } = await pool.query(`SELECT tag, amount_cents FROM transactions t JOIN users u ON u.id = t.user_id WHERE u.email = 'otieno@pesaflex.test' AND type = 'income'`);
    expect(rows).toEqual([{ tag: 'HELB_DISBURSEMENT', amount_cents: 4_500_000 }]);
  });
  it('allows only one active plan, and never reuses the same funding', async () => {
    const res = await send('post', '/api/student/plans', otieno, { fundingId, essentials: [], goalContributions: [] });
    expect(res.status).toBe(409);
  });
  it('raises an "essential due soon" alert, once a day', async () => {
    await get('/api/student/plans/current', otieno);
    await get('/api/student/plans/current', otieno);
    const a = await get('/api/student/alerts', otieno);
    const due = a.body.alerts.filter((x: { type: string }) => x.type === 'ESSENTIAL_DUE');
    expect(due).toHaveLength(1);
    expect(due[0].message).toMatch(/Rent \(hostel\)/);
  });
  it('marks an essential as paid', async () => {
    const plan = (await get('/api/student/plans/current', otieno)).body.plan;
    const rent = plan.essentials.find((e: { name: string }) => e.name === 'Rent (hostel)');
    const res = await send('patch', `/api/student/plans/${planId}/essentials/${rent.id}`, otieno, { isPaid: true });
    expect(res.status).toBe(200);
    expect(res.body.plan.essentials.find((e: { id: string }) => e.id === rent.id).isPaid).toBe(true);
  });
  it('an expense lowers today’s money left and comes back with the plan position', async () => {
    const cats = (await get('/api/student/categories', otieno)).body.categories;
    expect(cats.find((c: { slug: string }) => c.slug === 'hostel-rent').kind).toBe('essential');
    const eating = cats.find((c: { slug: string }) => c.slug === 'eating-out');
    const before = (await get('/api/student/plans/current', otieno)).body.plan.status_;
    const res = await send('post', '/api/student/transactions', otieno, { type: 'expense', amountCents: 50_000, categoryId: eating.id, occurredAt: new Date().toISOString() });
    expect(res.status).toBe(201);
    expect(res.body.plan.leftTodayCents).toBe(before.leftTodayCents - 50_000);
  });
  it('a student can remove their own mistaken entry; it is kept as a reversal', async () => {
    const list = await get('/api/student/expenses?pageSize=5', otieno);
    const entry = list.body.items.find((x: { type: string }) => x.type === 'expense');
    const res = await send('post', `/api/student/transactions/${entry.id}/remove`, otieno, { reason: 'Typed the wrong amount' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const { rows } = await pool.query('SELECT status, reversal_reason FROM transactions WHERE id = $1', [entry.id]);
    expect(rows[0]).toMatchObject({ status: 'reversed', reversal_reason: 'Removed by the student: Typed the wrong amount' });
    const after = await get('/api/student/expenses?pageSize=5', otieno);
    expect(after.body.items.some((x: { id: string }) => x.id === entry.id)).toBe(false);
  });
  it('one student can never read or change another student’s plan, goals or entries', async () => {
    const plan = (await get('/api/student/plans/current', otieno)).body.plan;
    expect((await send('post', `/api/student/plans/${plan.id}/close`, wanjiku)).status).toBe(404);
    expect((await send('patch', `/api/student/plans/${plan.id}/essentials/${plan.essentials[0].id}`, wanjiku, { isPaid: false })).status).toBe(404);
    const goal = (await get('/api/student/goals', otieno)).body.goals[0];
    expect((await send('post', `/api/student/goals/${goal.id}/deposits`, wanjiku, { amountCents: 100 })).status).toBe(404);
    expect((await send('delete', `/api/student/goals/${goal.id}`, wanjiku)).status).toBe(404);
    const income = (await get('/api/student/expenses', otieno)).body.items[0];
    expect((await send('post', `/api/student/transactions/${income.id}/remove`, wanjiku)).status).toBe(404);
    expect((await send('post', '/api/student/plans/preview', wanjiku, { fundingId: plan.id, essentials: [], goalContributions: [] })).status).toBe(404);
  });
  it('ends the plan early as abandoned', async () => {
    const res = await send('post', `/api/student/plans/${planId}/close`, otieno);
    expect(res.status).toBe(200);
    expect(res.body.plan).toMatchObject({ status: 'abandoned', status_: null });
    expect((await get('/api/student/plans/current', otieno)).body.plan).toBeNull();
  });
});

describe('demo plan, goals and alerts', () => {
  it('Wanjiku’s plan matches the wireframe figures', async () => {
    const { plan } = (await get('/api/student/plans/current', wanjiku)).body;
    expect(plan).toMatchObject({ planningDays: 60, dailyLimitCents: 23_000, totals: { flexibleCents: 1_380_000, bufferCents: 170_000 } });
    expect(plan.status_.envelopes).toHaveLength(9);
  });
  it('refuses a deposit above what a goal still needs, and archives instead of deleting', async () => {
    const goals = (await get('/api/student/goals', wanjiku)).body.goals;
    const em = goals.find((g: { name: string }) => g.name === 'Emergency fund');
    expect((await send('post', `/api/student/goals/${em.id}/deposits`, wanjiku, { amountCents: 500_000 })).status).toBe(400);
    const ok = await send('post', `/api/student/goals/${em.id}/deposits`, wanjiku, { amountCents: 20_000 });
    expect(ok.body.goal).toMatchObject({ savedCents: 100_000, percent: 20 });
    expect((await send('delete', `/api/student/goals/${em.id}`, wanjiku)).status).toBe(204);
    const { rows } = await pool.query('SELECT archived_at IS NOT NULL AS archived, (SELECT count(*)::int FROM goal_deposits WHERE goal_id = $1) AS deposits FROM savings_goals WHERE id = $1', [em.id]);
    expect(rows[0]).toEqual({ archived: true, deposits: 2 });
  });
  it('marks alerts read', async () => {
    await get('/api/student/plans/current', wanjiku);
    const a = await get('/api/student/alerts', wanjiku);
    expect(a.body.unreadCount).toBeGreaterThan(0);
    await send('post', '/api/student/alerts/read-all', wanjiku);
    expect((await get('/api/student/alerts?unread=true', wanjiku)).body.unreadCount).toBe(0);
  });
});

describe('support directory and profile', () => {
  it('lists active resources and filters them', async () => {
    const all = (await get('/api/student/resources', wanjiku)).body.resources;
    expect(all.length).toBe(7);
    const food = (await get('/api/student/resources?type=FOOD_SUPPORT', wanjiku)).body.resources;
    expect(food.map((r: { name: string }) => r.name)).toEqual(['Food Banking Kenya']);
    expect((await get("/api/student/resources?q=' OR 1=1 --", wanjiku)).body.resources).toEqual([]);
  });
  it('staff with content permission manage the directory; support staff cannot', async () => {
    expect((await send('post', '/api/admin/content/resources', support, { name: 'Campus Pantry', type: 'FOOD_SUPPORT', institution: 'Strathmore University' })).status).toBe(403);
    const c = await send('post', '/api/admin/content/resources', admin, { name: 'Campus Pantry', type: 'FOOD_SUPPORT', institution: 'Strathmore University', contact: '0712345678', latitude: -1.31, longitude: 36.81 });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    const off = await send('patch', `/api/admin/content/resources/${c.body.resource.id}`, admin, { isActive: false });
    expect(off.body.resource.isActive).toBe(false);
    expect((await get('/api/student/resources', wanjiku)).body.resources.some((r: { name: string }) => r.name === 'Campus Pantry')).toBe(false);
  });
  it('a student edits their own profile, with a valid Kenyan phone only', async () => {
    expect((await send('patch', '/api/student/profile', wanjiku, { phone: '12345' })).status).toBe(400);
    expect((await send('patch', '/api/student/profile', wanjiku, { role: 'admin' })).status).toBe(400);
    const ok = await send('patch', '/api/student/profile', wanjiku, { phone: '0722 000 111', university: 'Strathmore University' });
    expect(ok.body.profile).toMatchObject({ phone: '+254722000111', university: 'Strathmore University', email: 'wanjiku@pesaflex.test' });
  });
  it('planning rules are a sensitive setting only a super administrator can change', async () => {
    const body = { value: { bufferPercent: 15, criticalRunwayDays: 7, overspendWarningPercent: 80, essentialDueDays: 3 }, confirm: true };
    expect((await send('put', '/api/admin/settings/planning', admin, body)).status).toBe(403);
    const res = await send('put', '/api/admin/settings/planning', superC, body);
    expect([200, 204]).toContain(res.status);
  });
});
