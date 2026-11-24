const API = 'http://localhost:4000';
const H = { 'X-Requested-With': 'pesaflex-web', Origin: 'http://localhost:5173', 'Content-Type': 'application/json' };
const login = await fetch(API + '/api/auth/login', { method: 'POST', headers: H, body: JSON.stringify({ email: 'otieno@pesaflex.test', password: 'Passw0rd!demo' }) });
const cookie = login.headers.get('set-cookie').split(';')[0];
const h = { ...H, Cookie: cookie };
const j = (r) => r.json();
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Nairobi' }).format(new Date());
const plus = (n) => new Date(Date.parse(today + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
// a plan for Brian Otieno
const f = await j(await fetch(API + '/api/student/funding', { method: 'POST', headers: h, body: JSON.stringify({ source: 'FAMILY', amountCents: 1500000, receivedOn: today, periodEnd: plus(29) }) }));
await fetch(API + '/api/student/plans', { method: 'POST', headers: h, body: JSON.stringify({ fundingId: f.fundingEvent.id, essentials: [{ name: 'Rent', amountCents: 600000 }], goalContributions: [] }) });
const cats = (await j(await fetch(API + '/api/student/categories', { headers: h }))).categories;
const cat = cats.find((c) => c.slug === 'eating-out').id;
const time = async (fn) => { const t = performance.now(); const r = await fn(); return [performance.now() - t, r]; };
const stats = (a) => { const s = [...a].sort((x, y) => x - y); const q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))]; return { n: s.length, min: +s[0].toFixed(1), median: +q(0.5).toFixed(1), p95: +q(0.95).toFixed(1), max: +s.at(-1).toFixed(1) }; };
const add = [], dash = [], alertLatency = [];
// warm up
await fetch(API + '/api/student/plans/current', { headers: h });
for (let i = 0; i < 40; i++) {
  const [ms, r] = await time(() => fetch(API + '/api/student/transactions', { method: 'POST', headers: h, body: JSON.stringify({ type: 'expense', amountCents: 2000 + i * 100, categoryId: cat, note: 'latency test', occurredAt: new Date().toISOString() }) }).then(j));
  if (!r.plan) throw new Error(JSON.stringify(r));
  add.push(ms);
  const [d] = await time(() => fetch(API + '/api/student/plans/current', { headers: h }).then(j));
  dash.push(d);
}
// alert latency: from the request that overspends to the alert being visible through the API
for (let i = 0; i < 10; i++) {
  await fetch(API + '/api/student/alerts/read-all', { method: 'POST', headers: h });
  const t0 = performance.now();
  await fetch(API + '/api/student/transactions', { method: 'POST', headers: h, body: JSON.stringify({ type: 'expense', amountCents: 300000, categoryId: cat, note: 'big spend', occurredAt: new Date().toISOString() }) });
  const a = await j(await fetch(API + '/api/student/alerts?unread=true', { headers: h }));
  alertLatency.push(performance.now() - t0);
  if (i === 0) console.log('unread after overspend', a.unreadCount);
}
const out = { addExpenseWithRecalculation: stats(add), loadPlanWithStatus: stats(dash), overspendToAlertVisible: stats(alertLatency) };
console.log(JSON.stringify(out, null, 1));
(await import('node:fs')).writeFileSync('latency.json', JSON.stringify(out, null, 2));
