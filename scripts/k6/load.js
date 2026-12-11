// Load test with k6 virtual students (Chapter Seven, Section 7.4.5).
// Up to 100 students use the app at the same time: each opens the dashboard, records an expense, checks
// alerts and the entry list, then pauses as a person would. Run:  k6 run -e BASE_URL=http://localhost:4100 load.js
import http from 'k6/http';
import { check, sleep } from 'k6';

const BASE = __ENV.BASE_URL || 'http://localhost:4100';
const PEAK = Number(__ENV.PEAK || 100);

export const options = {
  setupTimeout: '5m',
  noCookiesReset: true,                  // each virtual student keeps its session between iterations
  stages: [
    { duration: '1m', target: PEAK },      // students arrive over a minute
    { duration: '2m', target: PEAK },      // all of them use the app for two minutes
    { duration: '30s', target: 0 },        // and leave
  ],
  thresholds: {
    http_req_failed: ['rate<0.01'],                               // fewer than 1% of requests fail
    'http_req_duration{name:add_expense}': ['p(95)<2000'],        // NFR: recalculation within 2 seconds
    'http_req_duration{name:plan_status}': ['p(95)<2000'],
    checks: ['rate>0.99'],
  },
};

const ip = (n) => `10.30.${Math.floor(n / 250)}.${(n % 250) + 1}`;
const hdr = (n, name) => ({ headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'pesaflex-web',
  Origin: BASE, 'X-Forwarded-For': ip(n) }, tags: { name } });
const day = (k) => new Date(Date.now() + 3 * 3600e3 + k * 86400e3).toISOString().slice(0, 10);

// before the test: one account with a 60-day plan for each virtual student
export function setup() {
  const stamp = Date.now(); const users = [];
  for (let n = 1; n <= PEAK; n++) {
    const jar = new http.CookieJar();
    const p = { ...hdr(n, 'setup'), jar };
    const email = `load${n}.${stamp}@k6.test`;
    http.post(`${BASE}/api/auth/register`, JSON.stringify({ fullName: `Load Student ${n}`, email, password: 'river-mango-2026', consent: true }), p);
    const f = http.post(`${BASE}/api/student/funding`, JSON.stringify({ source: 'HELB_LOAN', amountCents: 4500000, receivedOn: day(0), periodEnd: day(59) }), p);
    http.post(`${BASE}/api/student/plans`, JSON.stringify({ fundingId: f.json('fundingEvent.id'), goalContributions: [],
      essentials: [{ name: 'Rent (hostel)', amountCents: 1200000, dueDate: day(20) }, { name: 'Food (basic)', amountCents: 900000 }] }), p);
    users.push(email);
  }
  return { users };
}

let category = null;
export default function (data) {
  const n = __VU;
  if (__ITER === 0) {   // each virtual student signs in once and keeps the session cookie
    const r = http.post(`${BASE}/api/auth/login`, JSON.stringify({ email: data.users[(n - 1) % data.users.length], password: 'river-mango-2026' }), hdr(n, 'login'));
    check(r, { 'signed in': (x) => x.status === 200 });
    category = http.get(`${BASE}/api/student/categories`, hdr(n, 'categories')).json('categories').find((c) => c.slug === 'eating-out').id;
  }
  const plan = http.get(`${BASE}/api/student/plans/current`, hdr(n, 'plan_status'));
  check(plan, { 'dashboard shows the plan': (r) => r.status === 200 && r.json('plan.status_.safeToSpendCents') !== undefined });
  const add = http.post(`${BASE}/api/student/transactions`, JSON.stringify({ type: 'expense', amountCents: 2000 + Math.floor(Math.random() * 10000),
    categoryId: category, note: 'Snack', occurredAt: new Date().toISOString() }), hdr(n, 'add_expense'));
  check(add, { 'expense saved and plan recalculated': (r) => r.status === 201 && r.json('plan') !== null });
  const alerts = http.get(`${BASE}/api/student/alerts`, hdr(n, 'alerts'));
  check(alerts, { 'alerts load': (r) => r.status === 200 });
  const list = http.get(`${BASE}/api/student/expenses`, hdr(n, 'expenses'));
  check(list, { 'entry list loads': (r) => r.status === 200 });
  sleep(1 + Math.random() * 2);   // a person reads the screen before the next action
}
