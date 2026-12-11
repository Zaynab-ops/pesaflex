// Usability and accessibility test (Chapter Seven, Section 7.2.3).
// Opens the app in a 360-pixel phone window, runs the axe-core WCAG 2.2 AA rules on every student screen in light
// and dark mode, and checks keyboard use, error messages, tap targets, charts, motion, sideways scrolling and the
// time a new student needs to create a plan.   node accessibility.mjs   (BASE_URL = app with demonstration data)
import { chromium } from 'playwright';
import { AxeBuilder } from '@axe-core/playwright';

const BASE = process.env.BASE_URL || 'http://localhost:4999';
const SCREENS = ['/', '/plan', '/add', '/goals', '/support', '/alerts', '/profile'];
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
let passed = 0, run = 0;
const log = (id, test, ok, detail) => { run++; passed += ok; console.log(`${ok ? '✓' : '✗'} ${id} ${test} — ${detail}`); };
const scan = async (p) => (await new AxeBuilder({ page: p }).withTags(TAGS).analyze()).violations;
const sideways = (p) => p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
const open = async (p, path) => { await p.goto(BASE + path); await p.waitForLoadState('networkidle'); };

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });
const page = await ctx.newPage();

let v = [];                                                        // AX-01 sign-in and registration screens
for (const path of ['/login', '/register']) { await open(page, path); v.push(...await scan(page)); }
log('AX-01', 'Sign-in and registration pass WCAG 2.2 AA', v.length === 0, `${v.length} violations`);

await open(page, '/login');                                        // AX-02 keyboard only, focus visible
const reached = [];
for (let i = 0; i < 6; i++) {
  await page.keyboard.press('Tab');
  reached.push(await page.evaluate(() => { const e = document.activeElement, s = getComputedStyle(e);
    return { name: e.tagName === 'INPUT' ? e.type : e.textContent.trim(), ring: s.boxShadow !== 'none' || s.outlineStyle !== 'none' }; }));
}
const order = ['email', 'password', 'Sign in'].every((n) => reached.some((r) => r.name === n));
log('AX-02', 'Sign-in done with the keyboard, focus visible', order && reached.every((r) => r.ring),
  reached.map((r) => r.name).join(' → '));

await page.fill('input[type=email]', 'wanjiku@pesaflex.test');      // AX-03 errors are announced
await page.fill('input[type=password]', 'not-the-password');
await page.keyboard.press('Enter');
const alert = await page.getByRole('alert').textContent({ timeout: 10000 });
log('AX-03', 'A wrong password is announced (role="alert")', !!alert, `"${alert.trim()}"`);

await page.fill('input[type=password]', 'Passw0rd!demo');            // sign in as the demonstration student
await page.keyboard.press('Enter');
await page.waitForURL(BASE + '/');
for (const scheme of ['light', 'dark']) {                          // AX-04 to AX-06 every screen, both modes
  await page.emulateMedia({ colorScheme: scheme });
  let found = [], wide = [];
  for (const path of SCREENS) {
    await open(page, path);
    found.push(...(await scan(page)).map((x) => `${path}: ${x.id}`));
    if (await sideways(page)) wide.push(path);
  }
  log(scheme === 'light' ? 'AX-04' : 'AX-06', `${SCREENS.length} student screens pass WCAG 2.2 AA (${scheme} mode)`,
    found.length === 0, `${found.length} violations` + (found.length ? `: ${found.join(', ')}` : ''));
  if (scheme === 'light') log('AX-05', 'No sideways scrolling at 360 px', wide.length === 0,
    wide.length ? wide.join(', ') : `${SCREENS.length} of ${SCREENS.length} screens fit`);
}
await page.emulateMedia({ colorScheme: 'light' });

await open(page, '/');                                             // AX-07 tabs and main buttons easy to tap
const sizes = await page.$$eval('nav a, .btn-primary', (els) => els.map((e) => e.getBoundingClientRect().height)
  .filter((h) => h > 0));                                          // only controls shown on a phone
log('AX-07', 'Tabs and main buttons at least 40 px high', Math.min(...sizes) >= 40,
  `${sizes.length} controls, smallest ${Math.round(Math.min(...sizes))} px`);

await open(page, '/plan');                                         // AX-08 charts described in words
const charts = await page.$$eval('[role=img]', (els) => els.map((e) => e.getAttribute('aria-label') || ''));
log('AX-08', 'Charts have a text description', charts.length > 0 && charts.every((c) => c.length > 20),
  `${charts.length} chart(s): "${(charts[0] || '').slice(0, 60)}…"`);

await page.emulateMedia({ reducedMotion: 'reduce' });             // AX-09 reduced motion respected
await open(page, '/');
const moving = await page.$$eval('*', (els) => els.filter((e) => { const s = getComputedStyle(e);
  return parseFloat(s.animationDuration) > 0.01 && s.animationName !== 'none'
    || parseFloat(s.transitionDuration) > 0.01; }).length);
log('AX-09', 'Reduce-motion setting stops animations', moving === 0, `${moving} moving elements`);

const s = await (await browser.newContext({ viewport: { width: 360, height: 740 }, isMobile: true })).newPage();
let steps = 0; const act = async (done) => { steps++; await done; };   // AX-10 new student creates a plan (NFR5)
const t0 = Date.now();
await open(s, '/register');
await act(s.fill('#r-name', 'New Student'));
await act(s.fill('#r-email', `new.${Date.now()}@test.ke`));
await act(s.getByLabel('Password', { exact: true }).fill('river-mango-2026'));
await act(s.getByRole('checkbox', { name: /I agree/ }).check());
await act(s.getByRole('button', { name: 'Create account' }).click());
await act(s.getByRole('link', { name: 'Record funding' }).click());
await act(s.getByLabel('Amount received').fill('45000'));
await act(s.getByLabel('Must last until').fill(new Date(Date.now() + 62 * 864e5).toISOString().slice(0, 10)));
await act(s.getByRole('button', { name: /Next: essentials/ }).click());
for (const [name, ksh] of [['Rent (hostel)', '12000'], ['Food basics', '9000'], ['Transport pass', '3000']]) {
  await act(s.getByRole('button', { name: `+ ${name}` }).click());
  await act(s.getByLabel(`Amount for ${name}`).fill(ksh));
}
await act(s.getByRole('button', { name: 'Create survival plan' }).click());
const runway = await s.getByText(/Money lasts \d+ of \d+ days/).textContent({ timeout: 10000 });
const secs = (Date.now() - t0) / 1000;
log('AX-10', 'New student registers and creates a plan (NFR5)', !!runway && secs < 300,
  `${steps} actions, ${secs.toFixed(1)} s; dashboard shows "${runway}"`);

await browser.close();
console.log(`\n${passed} of ${run} checks passed`);
process.exitCode = passed === run ? 0 : 1;
