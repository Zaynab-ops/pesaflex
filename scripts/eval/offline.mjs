// Availability and offline-use test (Chapter Seven, Section 7.2.4; NFR6).
// Signs in once online, then cuts the connection and checks that the installed app still opens, shows the last
// figures, keeps an expense typed offline and uploads it exactly once when the connection returns. Finally it
// blocks the categorisation service to show that saving an expense does not depend on it.
//   node offline.mjs   (BASE_URL = app with the demonstration data loaded)
import { chromium } from 'playwright';

const BASE = process.env.BASE_URL || 'http://localhost:4999';
let passed = 0, run = 0;
const log = (id, test, ok, detail) => { run++; passed += ok; console.log(`${ok ? '✓' : '✗'} ${id} ${test} — ${detail}`); };
const count = (p) => p.evaluate(() => fetch('/api/student/expenses?pageSize=1', { headers: { 'X-Requested-With': 'pesaflex-web' } })
  .then((r) => r.json()).then((j) => j.total));                   // number of entries stored on the server

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 360, height: 740 }, isMobile: true });
const page = await ctx.newPage();
await page.goto(BASE + '/login');
await page.fill('input[type=email]', 'wanjiku@pesaflex.test');
await page.fill('input[type=password]', 'Passw0rd!demo');
await page.keyboard.press('Enter');
await page.waitForURL(BASE + '/');
await page.getByText(/left today|safe to spend/i).first().waitFor();
await page.evaluate(() => navigator.serviceWorker.ready);            // the app is installed on the phone
await page.goto(BASE + '/add'); await page.waitForLoadState('networkidle'); // categories saved for offline use
const before = await count(page);

await ctx.setOffline(true);                                           // OF-01 the connection is lost
await page.goto(BASE + '/');
const shell = await page.locator('nav:visible').count() > 0;          // the bottom tabs are drawn
log('OF-01', 'The app opens with no connection', shell, shell ? 'opened from the offline cache' : 'browser error page');

const bar = await page.getByText(/You are offline/).textContent({ timeout: 5000 });   // OF-02 last figures shown
const figure = await page.getByText(/KSh\s?[\d,]+/).first().textContent();
log('OF-02', 'Dashboard shows the last saved figures', !!bar && !!figure, `"${bar.trim().slice(0, 48)}…", ${figure.trim()}`);

await page.goto(BASE + '/add');                                       // OF-03 an expense typed offline is kept
await page.getByLabel('Amount', { exact: true }).fill('120');
await page.getByLabel(/What was it for/).fill('Matatu fare');
await page.getByRole('button', { name: 'Fare / Matatu', exact: true }).click();
await page.getByRole('button', { name: 'Save expense' }).click();
const kept = await page.getByRole('status').filter({ hasText: /Saved KSh/ }).textContent({ timeout: 5000 });
const queue = await page.evaluate(() => JSON.parse(localStorage.getItem('pesaflex.queue') || '[]').length);
log('OF-03', 'An expense typed offline is kept on the phone', queue === 1, `${queue} waiting: "${kept.trim().slice(2, 58)}…"`);

await ctx.setOffline(false);                                          // OF-04 uploaded once when back online
await page.evaluate(() => window.dispatchEvent(new Event('online')));
await page.waitForFunction(() => JSON.parse(localStorage.getItem('pesaflex.queue') || '[]').length === 0, null, { timeout: 15000 });
await page.waitForTimeout(1500);
await page.evaluate(() => window.dispatchEvent(new Event('online')));   // a second reconnect must not send it again
await page.waitForTimeout(1500);
const after = await count(page);
log('OF-04', 'It is uploaded exactly once on reconnecting', after === before + 1, `${before} entries before, ${after} after`);

const twice = await page.evaluate(async () => {                       // OF-05 a repeated upload is ignored
  const h = { 'Content-Type': 'application/json', 'X-Requested-With': 'pesaflex-web' };
  const { categories } = await fetch('/api/student/categories', { headers: h }).then((r) => r.json());
  const body = JSON.stringify({ type: 'expense', amountCents: 5000, categoryId: categories[0].id, note: 'Retry test',
    occurredAt: new Date().toISOString(), clientRef: crypto.randomUUID() });
  const send = () => fetch('/api/student/transactions', { method: 'POST', body,
    headers: h }).then((r) => r.status);
  return [await send(), await send()];
});
const total = await count(page);
log('OF-05', 'The same entry sent twice is stored once', total === after + 1, `answers ${twice.join(' then ')}, ${total - after} stored`);

await page.route('**/api/student/categorise', (r) => r.abort());     // OF-06 categorisation service unavailable
await page.goto(BASE + '/add');
await page.getByLabel('Amount', { exact: true }).fill('300');
await page.getByLabel(/What was it for/).fill('Java House lunch');
await page.waitForTimeout(800);
await page.getByRole('button', { name: 'Eating Out', exact: true }).click();
await page.getByRole('button', { name: 'Save expense' }).click();
const saved = await page.getByRole('status').filter({ hasText: /Saved KSh/ }).textContent({ timeout: 5000 });
log('OF-06', 'Expenses still save when the model is unavailable', /^✓/.test(saved.trim()), `"${saved.trim().slice(0, 62)}…"`);

await browser.close();
console.log(`\n${passed} of ${run} checks passed`);
process.exitCode = passed === run ? 0 : 1;
