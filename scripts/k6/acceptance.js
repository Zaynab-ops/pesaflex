// Acceptance test with k6 virtual students (Chapter Seven, Section 7.4).
// Each virtual user is one student who carries out the eight pilot tasks (T1-T8) through the same API the app
// uses, and every task is checked against its success measure. Run against a test server with M-Pesa in
// simulation mode:   k6 run -e BASE_URL=http://localhost:4100 acceptance.js
import http from 'k6/http';
import { check, group, sleep } from 'k6';
import { Counter, Trend } from 'k6/metrics';

const BASE = __ENV.BASE_URL || 'http://localhost:4100';
const RECEIPT = open('../../server/test/fixtures/receipt.jpg', 'b');
const STUDENTS = Number(__ENV.STUDENTS || 15);

export const options = {
  scenarios: { pilot: { executor: 'per-vu-iterations', vus: STUDENTS, iterations: 1, maxDuration: '5m' } },
  thresholds: {
    checks: ['rate==1.0'],                          // every success measure met by every student
    http_req_failed: ['rate==0'],                   // no unexpected error from the server
    'task_time{task:T1}': ['p(95)<60000'],          // each task finishes within a minute (time shown per task)
    'task_time{task:T2}': ['p(95)<300000'],         // NFR5: a plan is created in under five minutes
    'task_time{task:T3}': ['p(95)<60000'],
    'task_time{task:T4}': ['p(95)<60000'],
    'task_time{task:T5}': ['p(95)<60000'],
    'task_time{task:T6}': ['p(95)<60000'],
    'task_time{task:T7}': ['p(95)<60000'],
    'task_time{task:T8}': ['p(95)<60000'],
    tasks_completed: [`count==${STUDENTS * 8}`],    // 8 tasks x every student
  },
};
const tasksCompleted = new Counter('tasks_completed');
const taskTime = new Trend('task_time', true);

// each student comes from a different address, as on a real campus network
const ip = (n) => `10.20.${Math.floor(n / 250)}.${(n % 250) + 1}`;
const hdr = (n, json = true) => ({ headers: { ...(json ? { 'Content-Type': 'application/json' } : {}),
  'X-Requested-With': 'pesaflex-web', Origin: BASE, 'X-Forwarded-For': ip(n) } });
const post = (path, body, n) => http.post(BASE + path, JSON.stringify(body || {}), hdr(n));
const get = (path, n) => http.get(BASE + path, hdr(n));
const day = (k) => new Date(Date.now() + 3 * 3600e3 + k * 86400e3).toISOString().slice(0, 10); // Nairobi date
const uuid = () => 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
  const r = (Math.random() * 16) | 0; return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16); });

/** Runs one task, records its time and counts it as completed only if all its checks passed. */
function task(id, title, fn) {
  group(`${id} ${title}`, () => {
    const t0 = Date.now();
    const ok = fn();
    taskTime.add(Date.now() - t0, { task: id });
    if (ok) tasksCompleted.add(1, { task: id });
  });
}

// the group chair creates the test chama once, before the students start
export function setup() {
  const r = post('/api/auth/register', { fullName: 'Chama Chair', email: `chair.${Date.now()}@k6.test`,
    phone: '0700000001', password: 'river-mango-2026', consent: true }, 0);
  const g = post('/api/student/groups', { name: 'k6 Test Chama', contributionCents: 50000, frequency: 'weekly',
    loanFeePercent: 2, startsOn: day(-7) }, 0);
  if (r.status !== 201 || g.status !== 201) throw new Error(`setup failed: ${r.status} ${g.status}`);
  return { code: g.json('group.joinCode') };
}

export default function (data) {
  const n = __VU;
  let groupId;

  task('T1', 'Install the app and create an account', () => {
    const page = http.get(BASE + '/');
    const manifest = http.get(BASE + '/manifest.webmanifest');
    const sw = http.get(BASE + '/sw.js');
    const reg = post('/api/auth/register', { fullName: `Virtual Student ${n}`, email: `student${n}.${Date.now()}@k6.test`,
      phone: `07${String(10000000 + n * 7919).slice(0, 8)}`, password: 'river-mango-2026', consent: true }, n);
    return check(null, {
      'T1 app page loads': () => page.status === 200 && page.body.includes('id="root"'),
      'T1 app can be installed (manifest and service worker)': () => manifest.status === 200 && sw.status === 200,
      'T1 account created and signed in': () => reg.status === 201 && reg.json('user.role') === 'student',
    });
  });

  task('T2', 'Record money received and protect three essentials', () => {
    const f = post('/api/student/funding', { source: 'HELB_LOAN', amountCents: 4500000, receivedOn: day(0), periodEnd: day(59) }, n);
    const p = post('/api/student/plans', { fundingId: f.json('fundingEvent.id'), goalContributions: [], essentials: [
      { name: 'Rent (hostel)', amountCents: 1200000, dueDate: day(20) },
      { name: 'Food (basic)', amountCents: 900000 },
      { name: 'Transport', amountCents: 300000 }] }, n);
    return check(p, {
      'T2 funding recorded': () => f.status === 201,
      'T2 plan created': (r) => r.status === 201,
      'T2 plan starts on track': (r) => r.json('plan.status_.level') === 'ON_TRACK',
    });
  });

  task('T3', 'Find today\'s safe amount and how long the money lasts', () => {
    const s = get('/api/student/plans/current', n);
    // KSh 45,000 - 24,000 essentials = 21,000; 10% buffer leaves 18,900 over 60 days = KSh 315 a day
    return check(s, {
      'T3 safe-to-spend is KSh 315': (r) => r.json('plan.status_.safeToSpendCents') === 31500,
      'T3 60 days left, no early run-out': (r) => r.json('plan.status_.daysLeft') === 60 && !r.json('plan.status_.runsOutEarly'),
    });
  });

  task('T4', 'Record an expense by typing it and by pasting an M-Pesa message', () => {
    const cats = get('/api/student/categories', n).json('categories');
    const eating = cats.find((c) => c.slug === 'eating-out').id;
    const typed = post('/api/student/transactions', { type: 'expense', amountCents: 25000, categoryId: eating, note: 'Lunch',
      occurredAt: new Date().toISOString(), clientRef: uuid() }, n);
    const code = `TK${String.fromCharCode(65 + (n % 26))}${(1000000 + n * 7919).toString(36).toUpperCase().padEnd(7, 'X').slice(0, 7)}`;
    const parsed = post('/api/student/transactions/mpesa/parse', { sms: `${code} Confirmed. Ksh350.00 paid to CAMPUS CAFE. on 18/11/26 at 1:15 PM.New M-PESA balance is Ksh1,050.00. Transaction cost, Ksh0.00.` }, n);
    const saved = post('/api/student/transactions', { type: 'expense', amountCents: parsed.json('draft.amountCents'), categoryId: eating,
      tag: 'MPESA', mpesaCode: parsed.json('draft.mpesaCode'), occurredAt: parsed.json('draft.occurredAt'), clientRef: uuid() }, n);
    return check(null, {
      'T4 typed expense saved and plan recalculated': () => typed.status === 201 && typed.json('plan') !== null,
      'T4 M-Pesa message read (KSh 350, code)': () => parsed.status === 200 && parsed.json('draft.amountCents') === 35000 && parsed.json('draft.mpesaCode') === code,
      'T4 M-Pesa expense saved': () => saved.status === 201,
    });
  });

  task('T5', 'Scan a receipt and save it', () => {
    const p = hdr(n, false);
    const r = http.post(BASE + '/api/student/receipts', { image: http.file(RECEIPT, 'receipt.jpg', 'image/jpeg') }, p);
    const saved = r.status === 201 ? post('/api/student/transactions', { type: 'expense', amountCents: r.json('receipt.totalCents'),
      categoryId: r.json('receipt.suggestedCategoryId'), note: r.json('receipt.merchant'), occurredAt: new Date().toISOString(),
      receiptId: r.json('receipt.id'), clientRef: uuid() }, n) : null;
    return check(r, {
      'T5 receipt read: Naivas, KSh 385': (x) => x.status === 201 && x.json('receipt.totalCents') === 38500 && /NAIVAS/.test(x.json('receipt.merchant')),
      'T5 saved with the correct total': () => saved !== null && saved.status === 201,
    });
  });

  task('T6', 'Join the test chama and make a contribution', () => {
    const j = post('/api/student/groups/join', { code: data.code }, n);
    groupId = j.status === 201 ? j.json('group.id') : null;
    const c = groupId ? post(`/api/student/groups/${groupId}/contribute`, {}, n) : null;
    let pay = null;
    for (let i = 0; c && c.status === 202 && i < 30; i++) {   // the student enters the PIN on the phone; wait for M-Pesa
      sleep(0.5);
      pay = get(`/api/student/payments/${c.json('paymentId')}`, n).json('payment');
      if (pay.status !== 'pending') break;
    }
    return check(null, {
      'T6 joined with the code': () => j.status === 201,
      'T6 STK Push sent': () => c !== null && c.status === 202,
      'T6 contribution confirmed by M-Pesa': () => pay !== null && pay.status === 'success' && /^S[A-Z0-9]{9}$/.test(pay.mpesaReceipt),
    });
  });

  task('T7', 'Request a small loan and check affordability', () => {
    const q = get(`/api/student/groups/${groupId}/loans/quote?principalCents=10000&instalments=1&firstDueDate=${day(10)}`, n);
    const r = post(`/api/student/groups/${groupId}/loans`, { principalCents: 10000, purpose: 'FOOD', instalments: 1, firstDueDate: day(10) }, n);
    return check(q, {
      'T7 quote shows fee, schedule and new daily limit': (x) => x.status === 200 && x.json('quote.feeCents') === 200
        && x.json('quote.schedule').length === 1 && x.json('quote.affordability.dailyAfterCents') < x.json('quote.affordability.dailyBeforeCents'),
      'T7 request sent to the group for votes': () => r.status === 201 && r.json('loan.status') === 'voting',
    });
  });

  task('T8', 'Find a food-support service', () => {
    const s = get('/api/student/resources?type=FOOD_SUPPORT', n);
    return check(s, { 'T8 food-support services listed': (r) => r.status === 200 && r.json('resources').length > 0 });
  });

  group('Security: what other people cannot do', () => {
    const refused = http.expectedStatuses(401, 403, 404);  // these answers are the correct outcome, not failures
    const anon = http.get(BASE + '/api/student/plans/current', { jar: new http.CookieJar(), responseCallback: refused });
    const other = http.get(`${BASE}/api/student/groups/${uuid()}`, { ...hdr(n), responseCallback: refused });
    const admin = http.get(`${BASE}/api/admin/dashboard`, { ...hdr(n), responseCallback: refused });
    const forged = http.post(BASE + '/api/student/goals', JSON.stringify({ name: 'x', targetCents: 100 }),
      { headers: { 'Content-Type': 'application/json' }, responseCallback: refused });
    check(null, {
      'S1 no session: plan refused (401)': () => anon.status === 401,
      'S2 a group the student is not in: 404': () => other.status === 404,
      'S3 student on an admin route: refused': () => admin.status === 401 || admin.status === 403,
      'S4 change without the app\'s header: 403': () => forged.status === 403,
    });
  });
}
