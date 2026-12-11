// Daily safe-to-spend test (Chapter Seven, Section 7.4.1). Each case is a new virtual student with its own plan;
// the expected amount is worked out by hand from X = F - E - B - G and daily = X / D (rounded down to the cent).
//   k6 run -e BASE_URL=http://localhost:4100 safe-to-spend.js
import http from 'k6/http';
import { check } from 'k6';

const BASE = __ENV.BASE_URL || 'http://localhost:4100';
const day = (k) => new Date(Date.now() + 3 * 3600e3 + k * 86400e3).toISOString().slice(0, 10); // Nairobi date
const KSH = 100;                                                     // amounts are sent in cents
const CASES = [ // id, money F, essentials, savings goal G, days D, spent today, expected safe-to-spend (KSh)
  ['DS-01', 45000, [12000, 9000, 3000], 0, 60, 0, 315],              // (45,000 - 24,000) x 0.9 / 60
  ['DS-02', 20000, [8000, 2000], 0, 30, 0, 300],                     // (20,000 - 10,000) x 0.9 / 30
  ['DS-03', 45000, [12000, 9000, 3000], 3000, 60, 0, 265],           // (21,000 - 2,100 - 3,000) / 60
  ['DS-04', 10000, [3000], 0, 31, 0, 203.22],                        // 6,300 / 31 = 203.2258, rounded down
  ['DS-05', 45000, [12000, 9000, 3000], 0, 60, 500, 315],            // today's limit is fixed in the morning
  ['DS-06', 10000, [12000], 0, 30, 0, null],                         // essentials cost more than the money
];
export const options = { vus: 1, iterations: 1, thresholds: { checks: ['rate==1.0'] } };

export default function () {
  CASES.forEach(([id, F, essentials, G, D, spent, expected], i) => {
    const h = { headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'pesaflex-web', Origin: BASE,
      'X-Forwarded-For': `10.30.0.${i + 1}` }, responseCallback: http.expectedStatuses(200, 201, 400) };
    const post = (path, body) => http.post(BASE + path, JSON.stringify(body), h);
    post('/api/auth/register', { fullName: `Safe Spend ${id}`, email: `${id.toLowerCase()}.${Date.now()}@k6.test`,
      phone: `0711${String(100000 + i)}`, password: 'river-mango-2026', consent: true });
    const f = post('/api/student/funding', { source: 'HELB_LOAN', amountCents: F * KSH, receivedOn: day(0), periodEnd: day(D - 1) });
    const goal = G ? post('/api/student/goals', { name: 'Laptop fund', targetCents: 50000 * KSH, deadline: null }) : null;
    const p = post('/api/student/plans', { fundingId: f.json('fundingEvent.id'),
      essentials: essentials.map((a, k) => ({ name: `Essential ${k + 1}`, amountCents: a * KSH })),
      goalContributions: goal ? [{ goalId: goal.json('goal.id'), amountCents: G * KSH }] : [] });
    if (expected === null) {                                         // the plan must be refused with a clear reason
      check(p, { [`${id} plan refused: essentials cost more than the money`]: (r) => r.status === 400
        && /essentials cost more/.test(r.json('error.message')) });
      return;
    }
    const cats = spent ? http.get(BASE + '/api/student/categories', h).json('categories') : [];
    const eating = spent ? cats.find((c) => c.slug === 'eating-out').id : null;   // not a protected category
    if (spent) post('/api/student/transactions', { type: 'expense', amountCents: spent * KSH, categoryId: eating, note: 'Lunch',
      occurredAt: new Date().toISOString(), clientRef: `00000000-0000-4000-8000-00000000000${i}` });
    const s = http.get(BASE + '/api/student/plans/current', h).json('plan.status_');
    console.log(`${id}  F=${F}  E=${essentials.reduce((a, b) => a + b, 0)}  G=${G}  D=${D}  spent=${spent}  ` +
      `safe today=KSh ${s.safeToSpendCents / KSH}  left today=KSh ${s.leftTodayCents / KSH}  level=${s.level}`);
    check(s, {
      [`${id} safe to spend today is KSh ${expected}`]: (x) => x.safeToSpendCents === Math.round(expected * KSH),
      [`${id} left today is KSh ${expected - spent}`]: (x) => x.leftTodayCents === Math.round((expected - spent) * KSH),
    });
  });
}
