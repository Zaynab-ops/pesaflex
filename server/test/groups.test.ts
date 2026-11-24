import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { pool, query } from '../src/db/pool.js';
import { seed } from '../src/db/seed.js';
import { dispatchDueAlerts, quietDelay } from '../src/lib/alerts.js';
import { charWbNgrams, normalise, predictCategory } from '../src/lib/classifier.js';
import { parseB2cResult, parseStkCallback, stkPassword, timestamp } from '../src/lib/daraja.js';
import { runDailyJob } from '../src/lib/jobs.js';
import {
  addMonths, affordability, borrowLimit, checkRequest, cycleOf, loanFee, payoutPositionFor, schedule, votesNeeded,
} from '../src/lib/lending.js';
import { decrypt, encrypt, parseReceiptText, sniffImage, stopOcr } from '../src/lib/ocr.js';
import { clearSettingsCache } from '../src/lib/settings.js';
import { nairobiDate } from '../src/lib/time.js';
import { flexibleSpending } from '../src/routes/survival.js';

const app = createApp();
const H = { 'X-Requested-With': 'pesaflex-web', Origin: 'http://localhost:5173' };
const PW = 'Passw0rd!demo';
const TOKEN = 'test-callback-token-0123456789abcdef';
type Cookies = string[];
const login = async (path: string, email: string, password = PW) => {
  const res = await request(app).post(path).set(H).send({ email, password });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.headers['set-cookie'] as unknown as Cookies;
};
const get = (url: string, c: Cookies) => request(app).get(url).set('Cookie', c);
const send = (method: 'post' | 'patch' | 'put' | 'delete', url: string, c: Cookies, body: unknown = {}) =>
  request(app)[method](url).set(H).set('Cookie', c).send(body as object);
const shift = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const today = nairobiDate();
const RULES = { limitMultiplier: 2, maxLoanCents: 1_000_000, maxGroupExposurePercent: 50, maxInstalments: 4, maxRepayDays: 90, affordabilityPercent: 30 };

/** Simulated M-Pesa answers on the next tick; wait until the request leaves "pending". */
async function settled(paymentId: string, c: Cookies) {
  for (let i = 0; i < 50; i++) {
    const r = await get(`/api/student/payments/${paymentId}`, c);
    if (r.body.payment?.status !== 'pending') return r.body.payment;
    await new Promise((res) => setTimeout(res, 40));
  }
  throw new Error('payment never settled');
}

let otieno: Cookies, wanjiku: Cookies, jane: Cookies, admin: Cookies;

beforeAll(async () => {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await seed({ demo: true });
  clearSettingsCache();
  otieno = await login('/api/auth/login', 'otieno@pesaflex.test');
  wanjiku = await login('/api/auth/login', 'wanjiku@pesaflex.test');
  jane = await login('/api/auth/login', 'jane@pesaflex.test');
  admin = await login('/api/admin/auth/login', 'admin@pesaflex.test');
});
afterAll(async () => { await stopOcr(); await pool.end(); });

// ===================================================================== unit: lending rules
describe('lending rules (FR17, NFR11)', () => {
  it('needs a simple majority of members, counting the borrower’s request', () => {
    expect([1, 2, 3, 7, 8].map(votesNeeded)).toEqual([1, 2, 2, 4, 5]);
  });
  it('limits a member to twice their contributions, the global cap, the pool and the group exposure', () => {
    const base = { myContributionsCents: 150_000, poolCents: 600_000, outstandingCents: 0, contributedTotalCents: 1_400_000, rules: RULES };
    expect(borrowLimit(base)).toBe(300_000);                                                       // 2 x KSh 1,500
    expect(borrowLimit({ ...base, myContributionsCents: 900_000 })).toBe(600_000);                 // the pool is the limit
    expect(borrowLimit({ ...base, outstandingCents: 500_000 })).toBe(200_000);                    // 50% of 14,000 = 7,000 - 5,000 out
    expect(borrowLimit({ ...base, myContributionsCents: 5_000_000, poolCents: 9_000_000, contributedTotalCents: 90_000_000 })).toBe(1_000_000); // global cap
    expect(borrowLimit({ ...base, myContributionsCents: 0 })).toBe(0);
  });
  it('charges a flat fee in whole shillings, never compound interest', () => {
    expect(loanFee(150_000, 2)).toBe(3_000);   // 2% of KSh 1,500 = KSh 30
    expect(loanFee(155_000, 2)).toBe(3_100);   // KSh 31 (rounded down)
    expect(loanFee(100_000, 0)).toBe(0);
  });
  it('splits the total into fortnightly whole-shilling instalments that add up exactly', () => {
    const s = schedule(153_000, 2, '2026-10-15');
    expect(s).toEqual([{ seq: 1, dueDate: '2026-10-15', amountCents: 76_500 }, { seq: 2, dueDate: '2026-10-29', amountCents: 76_500 }]);
    const odd = schedule(100_100, 3, '2026-12-01');
    expect(odd.map((x) => x.amountCents)).toEqual([33_300, 33_300, 33_500]);
    expect(odd.reduce((a, b) => a + b.amountCents, 0)).toBe(100_100);
  });
  it('checks affordability against the flexible money left in the plan and shows the new daily limit', () => {
    const plan = { today: '2026-10-01', endDate: '2026-10-31', remainingFlexibleCents: 500_000, daysLeft: 30 };
    const ok = affordability({ plan, schedule: [{ dueDate: '2026-10-15', amountCents: 100_000 }], affordabilityPercent: 30 });
    expect(ok).toMatchObject({ ok: true, dailyBeforeCents: 16_666, dailyAfterCents: 13_333, repaymentsInPlanCents: 100_000 });
    const tooMuch = affordability({ plan, schedule: [{ dueDate: '2026-10-15', amountCents: 200_000 }], affordabilityPercent: 30 });
    expect(tooMuch.ok).toBe(false);
    expect(tooMuch.reason).toMatch(/40%/);
    const later = affordability({ plan, schedule: [{ dueDate: '2026-11-15', amountCents: 400_000 }], affordabilityPercent: 30 });
    expect(later).toMatchObject({ ok: true, repaymentsInPlanCents: 0 }); // due after this plan ends
    expect(affordability({ plan: null, schedule: [], affordabilityPercent: 30 }).ok).toBe(false);
  });
  it('lists every broken rule in plain language', () => {
    const p = checkRequest({ principalCents: 400_000, limitCents: 300_000, instalments: 5, firstDueDate: '2026-10-01', today: '2026-10-01',
      lastDueDate: '2027-03-01', rules: RULES, affordable: false, hasOpenLoan: true, enabled: false });
    expect(p).toHaveLength(7);
    expect(checkRequest({ principalCents: 100_000, limitCents: 300_000, instalments: 2, firstDueDate: '2026-10-10', today: '2026-10-01',
      lastDueDate: '2026-10-24', rules: RULES, affordable: true, hasOpenLoan: false, enabled: true })).toEqual([]);
  });
  it('works out weekly and monthly contribution cycles and the merry-go-round order', () => {
    expect(cycleOf('2026-11-01', 'weekly', '2026-11-01')).toEqual({ cycleNo: 1, start: '2026-11-01', end: '2026-11-07' });
    expect(cycleOf('2026-11-01', 'weekly', '2026-11-22')).toEqual({ cycleNo: 4, start: '2026-11-22', end: '2026-11-28' });
    expect(cycleOf('2026-01-31', 'monthly', '2026-03-15')).toMatchObject({ cycleNo: 2, start: '2026-02-28' });
    expect(cycleOf('2026-12-01', 'weekly', '2026-11-20').cycleNo).toBe(0);
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect([1, 2, 8, 9].map((c) => payoutPositionFor(c, 8))).toEqual([1, 2, 8, 1]);
  });
});

// ===================================================================== unit: essentials, classifier, receipts, Daraja, quiet hours
describe('survival engine: protected essentials are not counted twice', () => {
  it('draws spending in an essential category from its protected amount first', () => {
    const rows = [
      { day: '2026-11-02', categoryId: 'rent', amountCents: 1_200_000 },
      { day: '2026-11-02', categoryId: 'food', amountCents: 50_000 },
      { day: '2026-11-03', categoryId: 'food', amountCents: 80_000 },
      { day: '2026-11-03', categoryId: 'fun', amountCents: 30_000 },
    ];
    const essentials = [{ categoryId: 'rent', amountCents: 1_200_000 }, { categoryId: 'food', amountCents: 100_000 }];
    expect(flexibleSpending(rows, essentials)).toEqual([{ day: '2026-11-03', amountCents: 60_000 }]); // 30,000 food over + 30,000 fun
  });
});

describe('expense category model', () => {
  it('normalises text and builds the same character n-grams as scikit-learn', () => {
    expect(normalise('NAIVAS  Supermarket-Kilimani 123!')).toBe('naivas supermarket kilimani');
    expect(charWbNgrams('ab', 2, 4)).toEqual([' a', 'ab', 'b ', ' ab', 'ab ', ' ab ']);
    expect(charWbNgrams('a', 2, 4)).toEqual([' a', 'a ', ' a ']);
  });
  it('gives the same category and probability as the Python model it was exported from', () => {
    const parity = JSON.parse(readFileSync(new URL('./category-parity.json', import.meta.url), 'utf8')) as { text: string; label: string; p: number }[];
    for (const p of parity) {
      const r = predictCategory(p.text)!;
      expect(r.slug, p.text).toBe(p.label);
      expect(r.confidence).toBeCloseTo(p.p, 4);
    }
  });
  it('returns nothing for text with no letters', () => {
    expect(predictCategory('12345')).toBeNull();
  });
});

describe('receipt reading and storage', () => {
  it('finds the merchant, the total (not the subtotal) and the date', () => {
    const r = parseReceiptText('NAIVAS SUPERMARKET\nKILIMANI BRANCH\nDATE: 18/11/2026 13:42\nMILK 65.00\nSUBTOTAL 385.00\nTOTAL KES 385.00\nCASH 500.00\nCHANGE 115.00');
    expect(r).toEqual({ merchant: 'NAIVAS SUPERMARKET', totalCents: 38_500, date: '2026-11-18' });
  });
  it('reads other layouts: grand total with commas, named months, ISO dates', () => {
    expect(parseReceiptText('Java House\nTAX INVOICE\n19 Nov 2026\nLatte 350.00\nGRAND TOTAL KSH 1,250.00')).toMatchObject({ merchant: 'Java House', totalCents: 125_000, date: '2026-11-19' });
    expect(parseReceiptText('RECEIPT\nUSIU BOOKSHOP\n2026-11-02\nAMOUNT 480')).toMatchObject({ merchant: 'USIU BOOKSHOP', totalCents: 48_000, date: '2026-11-02' });
    expect(parseReceiptText('nothing useful here')).toMatchObject({ totalCents: null, date: null });
  });
  it('encrypts images with AES-256-GCM and detects tampering', () => {
    const img = readFileSync(new URL('./fixtures/receipt.jpg', import.meta.url));
    const { enc, iv, tag } = encrypt(img);
    expect(enc.equals(img)).toBe(false);
    expect(decrypt(enc, iv, tag).equals(img)).toBe(true);
    enc[10] = enc[10]! ^ 1;
    expect(() => decrypt(enc, iv, tag)).toThrow();
  });
  it('recognises images by their bytes, not by their name', () => {
    expect(sniffImage(readFileSync(new URL('./fixtures/receipt.jpg', import.meta.url)))).toBe('image/jpeg');
    expect(sniffImage(Buffer.from('<svg onload=alert(1)>'))).toBeNull();
  });
});

describe('M-Pesa Daraja adapter', () => {
  it('builds the STK password and a Nairobi timestamp', () => {
    expect(stkPassword('174379', 'passkey', '20261119120000')).toBe(Buffer.from('174379passkey20261119120000').toString('base64'));
    expect(timestamp(new Date('2026-11-19T09:05:07Z'))).toBe('20261119120507');
  });
  it('reads successful and cancelled STK callbacks and B2C results', () => {
    expect(parseStkCallback({ Body: { stkCallback: { MerchantRequestID: 'm', CheckoutRequestID: 'ws_CO_1', ResultCode: 0, ResultDesc: 'ok',
      CallbackMetadata: { Item: [{ Name: 'Amount', Value: 500 }, { Name: 'MpesaReceiptNumber', Value: 'SJK4H7XY2P' }, { Name: 'PhoneNumber', Value: 254712345678 }] } } } }))
      .toEqual({ providerRef: 'ws_CO_1', success: true, resultCode: 0, resultDesc: 'ok', receipt: 'SJK4H7XY2P', amountCents: 50_000 });
    expect(parseStkCallback({ Body: { stkCallback: { CheckoutRequestID: 'ws_CO_2', ResultCode: 1032, ResultDesc: 'Request cancelled by user' } } }))
      .toMatchObject({ success: false, resultCode: 1032, receipt: null, amountCents: null });
    expect(parseB2cResult({ Result: { ResultCode: 0, ResultDesc: 'ok', ConversationID: 'AG_1', TransactionID: 'SJL1ABCDEF',
      ResultParameters: { ResultParameter: [{ Key: 'TransactionAmount', Value: 1000 }] } } })).toMatchObject({ success: true, amountCents: 100_000, receipt: 'SJL1ABCDEF' });
    expect(parseStkCallback({ nonsense: true })).toBeNull();
  });
});

describe('quiet hours', () => {
  it('holds alerts until the quiet period ends, including over midnight', () => {
    expect(quietDelay(23 * 60, '22:00', '07:00')).toBe(8 * 60);
    expect(quietDelay(6 * 60 + 30, '22:00', '07:00')).toBe(30);
    expect(quietDelay(12 * 60, '22:00', '07:00')).toBe(0);
    expect(quietDelay(13 * 60, '12:00', '14:00')).toBe(60);
    expect(quietDelay(13 * 60, null, null)).toBe(0);
  });
});

// ===================================================================== API: groups, contributions, loans
describe('group savings (FR14)', () => {
  let groupId = ''; let code = '';
  it('creates a group with a join code; another student joins with it', async () => {
    const c = await send('post', '/api/student/groups', otieno, { name: 'Strathmore Study Chama', contributionCents: 50_000, frequency: 'weekly', loanFeePercent: 2, startsOn: shift(today, -7) });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    groupId = c.body.group.id; code = c.body.group.joinCode;
    expect(code).toMatch(/^[A-Z0-9]{6}$/);
    expect(c.body.group).toMatchObject({ myRole: 'chair', memberCount: 1, cycleNo: 2, balanceCents: 0 });
    const j = await send('post', '/api/student/groups/join', wanjiku, { code: code.toLowerCase() });
    expect(j.status, JSON.stringify(j.body)).toBe(201);
    expect(j.body.group.memberCount).toBe(2);
    expect((await send('post', '/api/student/groups/join', wanjiku, { code })).status).toBe(409);
    expect((await send('post', '/api/student/groups/join', wanjiku, { code: 'ZZZZZZ' })).status).toBe(404);
  });
  it('does not show a group to students who are not in it (BOLA)', async () => {
    expect((await get(`/api/student/groups/${groupId}`, jane)).status).toBe(404);
    expect((await send('post', `/api/student/groups/${groupId}/contribute`, jane)).status).toBe(404);
    expect((await get(`/api/student/groups/${groupId}`, admin)).status).toBe(401); // staff sessions are not student sessions
  });
  it('collects a contribution by STK Push; only the confirmation records the money, once', async () => {
    const r = await send('post', `/api/student/groups/${groupId}/contribute`, otieno);
    expect(r.status, JSON.stringify(r.body)).toBe(202);
    const p = await settled(r.body.paymentId, otieno);
    expect(p).toMatchObject({ status: 'success', simulated: true, amountCents: 50_000 });
    expect(p.mpesaReceipt).toMatch(/^S[0-9A-F]{9}$/);
    const g = await get(`/api/student/groups/${groupId}`, otieno);
    expect(g.body.group).toMatchObject({ balanceCents: 50_000, paidThisCycle: true, collectedThisCycleCents: 50_000, myContributionsCents: 50_000, myLimitCents: 25_000 }); // 2 x 500 = 1,000, but at most half of the KSh 500 pool may be lent
    // the same callback again changes nothing
    const { rows: [pr] } = await query<{ provider_ref: string }>('SELECT provider_ref FROM payment_requests WHERE id = $1', [r.body.paymentId]);
    const again = await request(app).post(`/api/payments/daraja/stk/${TOKEN}`).send({ Body: { stkCallback: { CheckoutRequestID: pr!.provider_ref, ResultCode: 0, ResultDesc: 'ok',
      CallbackMetadata: { Item: [{ Name: 'Amount', Value: 500 }, { Name: 'MpesaReceiptNumber', Value: 'SAGAIN0000' }] } } } });
    expect(again.body).toEqual({ ResultCode: 0, ResultDesc: 'Accepted' });
    const { rows: [n] } = await query<{ n: number }>(`SELECT count(*)::int AS n FROM group_ledger WHERE group_id = $1`, [groupId]);
    expect(n!.n).toBe(1);
    expect((await send('post', `/api/student/groups/${groupId}/contribute`, otieno)).status).toBe(409); // already paid this cycle
  });
  it('records nothing when the student cancels the M-PESA prompt', async () => {
    await query(`UPDATE users SET phone = '+254700000001' WHERE email = 'wanjiku@pesaflex.test'`); // simulator: this number cancels
    const r = await send('post', `/api/student/groups/${groupId}/contribute`, wanjiku);
    const p = await settled(r.body.paymentId, wanjiku);
    expect(p).toMatchObject({ status: 'failed', resultDesc: 'Request cancelled by user' });
    const g = await get(`/api/student/groups/${groupId}`, wanjiku);
    expect(g.body.group.balanceCents).toBe(50_000);
    await query(`UPDATE users SET phone = '+254712345678' WHERE email = 'wanjiku@pesaflex.test'`);
    const ok = await send('post', `/api/student/groups/${groupId}/contribute`, wanjiku);
    expect((await settled(ok.body.paymentId, wanjiku)).status).toBe('success');
  });
  it('rejects callbacks with a wrong token or an amount that does not match', async () => {
    expect((await request(app).post('/api/payments/daraja/stk/wrong-token-wrong-token-wrong').send({})).status).toBe(404);
    const { rows: [u] } = await query<{ id: string }>(`SELECT id FROM users WHERE email = 'otieno@pesaflex.test'`);
    await query(`INSERT INTO payment_requests (kind, user_id, group_id, amount_cents, phone, provider_ref) VALUES ('contribution', $1, $2, 50000, '+254798765432', 'ws_CO_MISMATCH')`, [u!.id, groupId]);
    await request(app).post(`/api/payments/daraja/stk/${TOKEN}`).send({ Body: { stkCallback: { CheckoutRequestID: 'ws_CO_MISMATCH', ResultCode: 0, ResultDesc: 'ok',
      CallbackMetadata: { Item: [{ Name: 'Amount', Value: 5 }, { Name: 'MpesaReceiptNumber', Value: 'SMISMATCH0' }] } } } });
    const { rows: [pr] } = await query<{ status: string; result_desc: string }>(`SELECT status, result_desc FROM payment_requests WHERE provider_ref = 'ws_CO_MISMATCH'`);
    expect(pr).toMatchObject({ status: 'failed', result_desc: expect.stringMatching(/mismatch/) });
  });
  it('keeps the group ledger append-only', async () => {
    await expect(query('UPDATE group_ledger SET amount_cents = 1')).rejects.toThrow(/append-only/);
    await expect(query('DELETE FROM group_ledger')).rejects.toThrow(/append-only/);
  });
});

describe('peer-to-peer loans (FR17)', () => {
  let groupId = ''; let loanId = '';
  beforeAll(async () => {
    const { rows: [g] } = await query<{ id: string }>(`SELECT id FROM savings_groups WHERE name = 'Strathmore Study Chama'`);
    groupId = g!.id;
    // a second week of contributions, so both members have saved KSh 1,000
    await query(`UPDATE savings_groups SET starts_on = starts_on - 7 WHERE id = $1`, [groupId]);
    for (const c of [otieno, wanjiku]) {
      const r = await send('post', `/api/student/groups/${groupId}/contribute`, c);
      expect(r.status, JSON.stringify(r.body)).toBe(202);
      await settled(r.body.paymentId, c);
    }
  });
  it('refuses a quote check without a survival plan (affordability needs a plan)', async () => {
    const q = await get(`/api/student/groups/${groupId}/loans/quote?principalCents=50000&instalments=1&firstDueDate=${shift(today, 10)}`, otieno);
    expect(q.status).toBe(200);
    expect(q.body.quote).toMatchObject({ allowed: false, affordability: { ok: false } });
  });
  it('quotes pool, limit, fee, schedule and the effect on the daily limit (WF-11)', async () => {
    const f = await send('post', '/api/student/funding', otieno, { source: 'HELB_LOAN', amountCents: 2_000_000, receivedOn: today, periodEnd: shift(today, 29) });
    const plan = await send('post', '/api/student/plans', otieno, { fundingId: f.body.fundingEvent.id, essentials: [{ name: 'Rent', amountCents: 800_000 }], goalContributions: [] });
    expect(plan.status, JSON.stringify(plan.body)).toBe(201);
    const q = await get(`/api/student/groups/${groupId}/loans/quote?principalCents=100000&instalments=2&firstDueDate=${shift(today, 10)}`, otieno);
    expect(q.body.quote).toMatchObject({
      poolCents: 200_000, myContributionsCents: 100_000, limitCents: 100_000, feePercent: 2, feeCents: 2_000, totalCents: 102_000, allowed: true,
      schedule: [{ seq: 1, dueDate: shift(today, 10), amountCents: 51_000 }, { seq: 2, dueDate: shift(today, 24), amountCents: 51_000 }],
      affordability: { ok: true, repaymentsInPlanCents: 102_000 },
    });
    expect(q.body.quote.affordability.dailyAfterCents).toBeLessThan(q.body.quote.affordability.dailyBeforeCents);
    const tooBig = await send('post', `/api/student/groups/${groupId}/loans`, otieno, { principalCents: 150_000, purpose: 'RENT_GAP', instalments: 1, firstDueDate: shift(today, 10) });
    expect(tooBig.status).toBe(400);
    expect(tooBig.body.error.message).toMatch(/limit/);
  });
  it('approves on a majority vote, pays out by B2C and adds the repayments to the plan', async () => {
    const r = await send('post', `/api/student/groups/${groupId}/loans`, otieno, { principalCents: 100_000, purpose: 'COURSE_MATERIALS', instalments: 2, firstDueDate: shift(today, 10) });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    loanId = r.body.loan.id;
    expect(r.body.loan).toMatchObject({ status: 'voting', votesNeeded: 2, approvals: 1 });
    expect((await send('post', `/api/student/loans/${loanId}/vote`, otieno, { approve: true })).status).toBe(400); // not on your own loan
    const again = await send('post', `/api/student/groups/${groupId}/loans`, otieno, { principalCents: 50_000, purpose: 'OTHER', instalments: 1, firstDueDate: shift(today, 10) });
    expect(again.status).toBe(400); // one open loan per member
    const alert = await get('/api/student/alerts', wanjiku);
    expect(alert.body.alerts.some((a: { type: string }) => a.type === 'LOAN_VOTE')).toBe(true);
    const v = await send('post', `/api/student/loans/${loanId}/vote`, wanjiku, { approve: true });
    expect(v.status, JSON.stringify(v.body)).toBe(200);
    expect((await send('post', `/api/student/loans/${loanId}/vote`, wanjiku, { approve: true })).status).toBe(409);
    // wait for the simulated B2C result
    for (let i = 0; i < 50; i++) {
      const { rows: [l] } = await query<{ status: string }>('SELECT status FROM loans WHERE id = $1', [loanId]);
      if (l!.status === 'disbursed') break;
      await new Promise((res) => setTimeout(res, 40));
    }
    const loans = await get('/api/student/loans', otieno);
    const mine = loans.body.loans.find((l: { id: string }) => l.id === loanId);
    expect(mine).toMatchObject({ status: 'disbursed', approvals: 2, totalCents: 102_000 });
    const plan = (await get('/api/student/plans/current', otieno)).body.plan;
    const repayments = plan.essentials.filter((e: { name: string }) => e.name.startsWith('Loan repayment'));
    expect(repayments.map((e: { amountCents: number }) => e.amountCents)).toEqual([51_000, 51_000]);
    expect(plan.totals.essentialsCents).toBe(800_000 + 102_000);
    const g = await get(`/api/student/groups/${groupId}`, otieno);
    expect(g.body.group.balanceCents).toBe(100_000); // KSh 2,000 contributed - KSh 1,000 lent
  });
  it('collects repayments by STK Push, marks the essentials paid and closes the loan', async () => {
    const loan = (await get('/api/student/loans', otieno)).body.loans.find((l: { id: string }) => l.id === loanId);
    for (const inst of loan.instalments) {
      const r = await send('post', `/api/student/loans/${loanId}/repay`, otieno, { instalmentId: inst.id });
      expect(r.status, JSON.stringify(r.body)).toBe(202);
      expect((await settled(r.body.paymentId, otieno)).status).toBe('success');
    }
    const { rows: [l] } = await query<{ status: string }>('SELECT status FROM loans WHERE id = $1', [loanId]);
    expect(l!.status).toBe('repaid');
    const plan = (await get('/api/student/plans/current', otieno)).body.plan;
    expect(plan.essentials.filter((e: { name: string; isPaid: boolean }) => e.name.startsWith('Loan repayment') && e.isPaid)).toHaveLength(2);
    // repayments are paid from the protected essentials, so they do not reduce today's flexible money
    expect(plan.status_.spentTodayCents).toBe(100_000); // only today's two KSh 500 contributions count
    const g = await get(`/api/student/groups/${groupId}`, otieno);
    expect(g.body.group.balanceCents).toBe(202_000);
    const { rows: audit } = await query<{ action: string }>(`SELECT action FROM audit_logs WHERE target_id = $1 ORDER BY created_at`, [loanId]);
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(['loan.request', 'loan.vote_approve', 'loan.approved', 'loan.disbursed', 'loan.repayment']));
  });
  it('rejects a request once a majority can no longer approve it', async () => {
    const r = await send('post', `/api/student/groups/${groupId}/loans`, wanjiku, { principalCents: 50_000, purpose: 'FOOD', instalments: 1, firstDueDate: shift(today, 7) });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const v = await send('post', `/api/student/loans/${r.body.loan.id}/vote`, otieno, { approve: false });
    expect(v.body.loan.status).toBe('rejected');
  });
});

// ===================================================================== API: receipts, suggestions, offline, alerts, privacy
describe('receipt scanning (FR10) and category suggestions', () => {
  let receiptId = '';
  it('reads a receipt photo, stores it encrypted and suggests a category', async () => {
    const r = await request(app).post('/api/student/receipts').set(H).set('Cookie', otieno).attach('image', new URL('./fixtures/receipt.jpg', import.meta.url).pathname);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.receipt).toMatchObject({ provider: 'tesseract', merchant: 'NAIVAS SUPERMARKET', totalCents: 38_500, date: '2026-11-18' });
    expect(r.body.receipt.suggestedCategoryId).toBeTruthy();
    receiptId = r.body.receipt.id;
    const { rows: [row] } = await query<{ image_enc: Buffer }>('SELECT image_enc FROM receipts WHERE id = $1', [receiptId]);
    expect(row!.image_enc.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))).toBe(false); // not stored as a plain JPEG
  }, 60_000);
  it('shows the image only to its owner', async () => {
    const own = await get(`/api/student/receipts/${receiptId}/image`, otieno);
    expect(own.status).toBe(200);
    expect(own.headers['content-type']).toBe('image/jpeg');
    expect(own.headers['cache-control']).toBe('no-store');
    expect((await get(`/api/student/receipts/${receiptId}/image`, wanjiku)).status).toBe(404);
  });
  it('refuses files that are not images', async () => {
    const r = await request(app).post('/api/student/receipts').set(H).set('Cookie', otieno).attach('image', Buffer.from('<html>'), 'receipt.jpg');
    expect(r.status).toBe(400);
  });
  it('links the receipt to the saved expense and stores the model’s suggestion with the choice', async () => {
    const cats = (await get('/api/student/categories', otieno)).body.categories as { id: string; slug: string }[];
    const groceries = cats.find((c) => c.slug === 'groceries')!.id;
    const t = await send('post', '/api/student/transactions', otieno, { type: 'expense', amountCents: 38_500, categoryId: groceries, note: 'NAIVAS SUPERMARKET',
      occurredAt: new Date().toISOString(), receiptId, suggestedSlug: 'groceries', clientRef: '6f1c2d3e-4b5a-4c6d-8e7f-901234567890' });
    expect(t.status, JSON.stringify(t.body)).toBe(201);
    const { rows: [r] } = await query<{ transaction_id: string }>('SELECT transaction_id FROM receipts WHERE id = $1', [receiptId]);
    expect(r!.transaction_id).toBe(t.body.id);
    const { rows: fb } = await query<{ suggested_slug: string; chosen_slug: string }>('SELECT suggested_slug, chosen_slug FROM category_feedback');
    expect(fb).toContainEqual({ suggested_slug: 'groceries', chosen_slug: 'groceries' });
  });
  it('suggests a category for typed text', async () => {
    const r = await send('post', '/api/student/categorise', otieno, { text: 'matatu to town' });
    expect(r.body.suggestion).toMatchObject({ slug: 'fare-matatu' });
  });
});

describe('offline entries (FR8)', () => {
  it('records an entry uploaded twice only once', async () => {
    const cats = (await get('/api/student/categories', wanjiku)).body.categories as { id: string; slug: string }[];
    const body = { type: 'expense', amountCents: 12_000, categoryId: cats.find((c) => c.slug === 'eating-out')!.id, note: 'Offline lunch',
      occurredAt: new Date(Date.now() - 3_600_000).toISOString(), clientRef: '0a1b2c3d-4e5f-4a6b-8c7d-8e9f00112233', queuedOffline: true };
    const a = await send('post', '/api/student/transactions', wanjiku, body);
    const b = await send('post', '/api/student/transactions', wanjiku, body);
    expect(a.status).toBe(201);
    expect(b.status).toBe(200);
    expect(b.body).toMatchObject({ id: a.body.id, duplicate: true });
    const { rows: [t] } = await query<{ source: string; n: number }>(`SELECT min(source) AS source, count(*)::int AS n FROM transactions WHERE client_ref = $1`, [body.clientRef]);
    expect(t).toEqual({ source: 'offline', n: 1 });
  });
});

describe('alert channels and quiet hours (FR2, FR12)', () => {
  it('needs a phone number for SMS and queues deliveries for the chosen channels', async () => {
    const reg = await request(app).post('/api/auth/register').set(H).send({ consent: true, fullName: 'Grace Wambui', email: 'grace@pesaflex.test', password: 'tiger-lily-2026' });
    const grace = reg.headers['set-cookie'] as unknown as Cookies;
    const bad = await send('put', '/api/student/alert-preferences', grace, { alertChannels: ['sms'], quietStart: null, quietEnd: null });
    expect(bad.status).toBe(400);
    const ok = await send('put', '/api/student/alert-preferences', wanjiku, { alertChannels: ['email', 'sms'], quietStart: null, quietEnd: null });
    expect(ok.body.preferences.alertChannels).toEqual(['in_app', 'email', 'sms']);
    await query(`DELETE FROM student_alerts WHERE user_id = (SELECT id FROM users WHERE email = 'wanjiku@pesaflex.test')`);
    await get('/api/student/plans/current', wanjiku); // raises today's alerts
    const { rows } = await query<{ channel: string; status: string }>(
      `SELECT d.channel, d.status FROM alert_deliveries d JOIN student_alerts a ON a.id = d.alert_id JOIN users u ON u.id = a.user_id WHERE u.email = 'wanjiku@pesaflex.test'`);
    expect(rows.length).toBeGreaterThan(0);
    expect(new Set(rows.map((r) => r.channel))).toEqual(new Set(['email', 'sms']));
    expect(await dispatchDueAlerts()).toBeGreaterThan(0);
    const { rows: after } = await query<{ status: string }>(`SELECT status FROM alert_deliveries`);
    expect(after.every((r) => ['logged', 'sent', 'skipped'].includes(r.status))).toBe(true);
  });
  it('holds deliveries during quiet hours', async () => {
    const now = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Nairobi', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());
    const [h] = now.split(':').map(Number) as [number];
    const start = `${String(h).padStart(2, '0')}:00`; const end = `${String((h + 2) % 24).padStart(2, '0')}:00`;
    await send('put', '/api/student/alert-preferences', otieno, { alertChannels: ['email'], quietStart: start, quietEnd: end });
    await query(`DELETE FROM student_alerts WHERE user_id = (SELECT id FROM users WHERE email = 'otieno@pesaflex.test')`);
    const { raiseAlert } = await import('../src/lib/alerts.js');
    const { rows: [u] } = await query<{ id: string }>(`SELECT id FROM users WHERE email = 'otieno@pesaflex.test'`);
    await raiseAlert(u!.id, { type: 'RUNWAY_SHORT', severity: 'CRITICAL', message: 'test', day: today });
    const { rows: [d] } = await query<{ wait: number }>(
      `SELECT extract(epoch FROM d.send_after - now())::int AS wait FROM alert_deliveries d JOIN student_alerts a ON a.id = d.alert_id WHERE a.user_id = $1`, [u!.id]);
    expect(d!.wait).toBeGreaterThan(60 * 60); // at least an hour away
  });
});

describe('daily recalculation job (FR11)', () => {
  it('runs once per day and closes plans whose period is over', async () => {
    await query(`UPDATE survival_plans SET end_date = $1, start_date = least(start_date, $1) WHERE user_id = (SELECT id FROM users WHERE email = 'wanjiku@pesaflex.test')`, [shift(today, -1)]);
    const first = await runDailyJob(today);
    expect(first).toMatchObject({ plansClosed: 1 });
    expect(first!.plansChecked).toBeGreaterThanOrEqual(1);
    expect(await runDailyJob(today)).toBeNull();
  });
});

describe('data protection (NFR4)', () => {
  it('exports everything held about the student as JSON', async () => {
    const r = await get('/api/student/export', otieno);
    expect(r.status).toBe(200);
    expect(r.headers['content-disposition']).toMatch(/attachment; filename="pesaflex-my-data-/);
    expect(r.body.profile.email).toBe('otieno@pesaflex.test');
    expect(r.body.transactions.length).toBeGreaterThan(0);
    expect(r.body.loans).toHaveLength(1);
    expect(JSON.stringify(r.body)).not.toMatch(/password_hash|image_enc/);
  });
  it('deletes an account: personal details erased, receipts gone, sign-in refused, records kept anonymously', async () => {
    const bad = await send('post', '/api/student/account/delete', otieno, { password: 'wrong', confirm: 'DELETE' });
    expect(bad.status).toBe(400);
    // the chair of a group with other members must hand over first
    expect((await send('post', '/api/student/account/delete', otieno, { password: PW, confirm: 'DELETE' })).body.error.message).toMatch(/group/);
    const reg = await request(app).post('/api/auth/register').set(H).send({ consent: true, fullName: 'Leaving Student', email: 'leaving@pesaflex.test', password: 'goodbye-river-77', phone: '0722000111' });
    const c = reg.headers['set-cookie'] as unknown as Cookies;
    const del = await send('post', '/api/student/account/delete', c, { password: 'goodbye-river-77', confirm: 'DELETE' });
    expect(del.status).toBe(204);
    expect((await get('/api/student/profile', c)).status).toBe(401);
    expect((await request(app).post('/api/auth/login').set(H).send({ email: 'leaving@pesaflex.test', password: 'goodbye-river-77' })).status).toBe(401);
    const { rows: [u] } = await query<{ full_name: string; phone: string | null; status: string; email: string }>(`SELECT full_name, phone, status, email FROM users WHERE email LIKE 'deleted-%'`);
    expect(u).toMatchObject({ full_name: 'Deleted student', phone: null, status: 'deleted' });
  });
});
