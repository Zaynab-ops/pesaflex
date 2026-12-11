// Data-efficiency test (Chapter Seven, Section 7.2.6; NFR8).
// Counts the bytes that really cross the network (not those served from the phone's cache) when a student opens
// the app for the first time, opens it again, records an expense and scans a receipt photo from a 12-megapixel camera.
//   node data-efficiency.mjs   (BASE_URL = app with the demonstration data loaded)
import { chromium } from 'playwright';

const BASE = process.env.BASE_URL || 'http://localhost:4999';
const PHOTO = new URL('./fixtures/camera-receipt.jpg', import.meta.url).pathname;   // 4032 x 3024, 2.1 MB
let passed = 0, run = 0;
const log = (id, test, ok, detail) => { run++; passed += ok; console.log(`${ok ? '✓' : '✗'} ${id} ${test} — ${detail}`); };
const kb = (b) => `${(b / 1024).toFixed(1)} KB`;

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 360, height: 740 }, isMobile: true });
let bytes = 0, urls = [];                                             // every request that reached the network
ctx.on('requestfinished', async (req) => {
  const res = await req.response();
  if (!res || res.fromServiceWorker()) return;                        // answered from the phone: no data used
  const s = await req.sizes();
  bytes += s.requestHeadersSize + s.requestBodySize + s.responseHeadersSize + s.responseBodySize;
  urls.push(req.url());
});
const measure = async (fn) => { bytes = 0; urls = []; await fn(); await page.waitForTimeout(1500); return bytes; };
const page = await ctx.newPage();

const first = await measure(async () => {                            // DE-01 first visit, then signing in
  await page.goto(BASE + '/login');
  await page.fill('input[type=email]', 'wanjiku@pesaflex.test');
  await page.fill('input[type=password]', 'Passw0rd!demo');
  await page.keyboard.press('Enter');
  await page.getByText('Safe to spend today').first().waitFor();
  await page.evaluate(() => navigator.serviceWorker.ready);
});
log('DE-01', 'First visit downloads the app once', first < 600 * 1024, `${kb(first)} in ${urls.length} requests`);
const admin = urls.some((u) => /admin/i.test(u));                     // DE-02 student never downloads admin code
log('DE-02', 'Students do not download the admin portal', !admin, admin ? 'admin code requested' : 'no admin files requested');

await page.goto(BASE + '/'); await page.waitForTimeout(1500);        // let the service worker take control
const again = await measure(async () => {                            // DE-03 routine opening of the dashboard
  await page.reload();
  await page.getByText('Safe to spend today').first().waitFor();
});
log('DE-03', 'Opening the installed app again', again < 300 * 1024, `${kb(again)} in ${urls.length} requests (target: a few hundred KB)`);

await page.goto(BASE + '/add'); await page.waitForLoadState('networkidle');
const expense = await measure(async () => {                          // DE-04 recording an expense
  await page.getByLabel('Amount', { exact: true }).fill('80');
  await page.getByRole('button', { name: 'Fare / Matatu', exact: true }).click();
  await page.getByRole('button', { name: 'Save expense' }).click();
  await page.getByRole('status').filter({ hasText: /Saved KSh/ }).waitFor();
});
log('DE-04', 'Recording an expense', expense < 20 * 1024, `${kb(expense)} sent and received`);

await page.getByRole('tab', { name: 'Receipt' }).click();             // DE-05 photo shrunk before upload
const upload = page.waitForRequest((r) => r.url().endsWith('/api/student/receipts') && r.method() === 'POST');
await page.setInputFiles('input[type=file]', PHOTO);
const req = await upload; await req.response();
const sent = (await req.sizes()).requestBodySize;                  // bytes of the uploaded form
const original = (await import('node:fs')).statSync(PHOTO).size;
log('DE-05', 'Receipt photo compressed on the phone', sent < 400 * 1024,
  `${kb(original)} photo sent as ${kb(sent)} (${Math.round((1 - sent / original) * 100)} percent smaller)`);

const day = 3 * again + 2 * expense;                                 // DE-06 a typical day: 3 opens, 2 expenses
log('DE-06', 'A day of routine use (3 opens, 2 expenses)', day < 300 * 1024, `${kb(day)}`);

await browser.close();
console.log(`\n${passed} of ${run} checks passed`);
process.exitCode = passed === run ? 0 : 1;
