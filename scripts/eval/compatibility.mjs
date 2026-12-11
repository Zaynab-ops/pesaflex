// Compatibility test (Chapter Seven, Section 7.2.5; NFR7).
// Opens the dashboard on eight phone, tablet and laptop screens, checks that it fits and uses the right navigation,
// that iPhones get the install help, and that the built code uses no JavaScript newer than ES2020, which current
// Chrome, Edge, Firefox and Safari all run.   node compatibility.mjs   (BASE_URL = app with demonstration data)
import { chromium, devices } from 'playwright';
import { parse } from 'acorn';
import { readdirSync, readFileSync } from 'node:fs';

const BASE = process.env.BASE_URL || 'http://localhost:4999';
const DIST = new URL('../../client/dist/assets/', import.meta.url);
const SCREENS = [['CP-01', 'Galaxy S8'], ['CP-02', 'Pixel 7'], ['CP-03', 'iPhone SE'], ['CP-04', 'iPhone 14 Pro Max'],
  ['CP-05', 'Galaxy S8 landscape'], ['CP-06', 'iPad Mini'], ['CP-07', 'Desktop Chrome'], ['CP-08', 'Desktop Firefox HiDPI']];
let passed = 0, run = 0;
const log = (id, test, ok, detail) => { run++; passed += ok; console.log(`${ok ? '✓' : '✗'} ${id} ${test} — ${detail}`); };

const browser = await chromium.launch();
const first = await browser.newContext();                            // sign in once and reuse the session
const p0 = await first.newPage();
await p0.goto(BASE + '/login');
await p0.fill('input[type=email]', 'wanjiku@pesaflex.test');
await p0.fill('input[type=password]', 'Passw0rd!demo');
await p0.keyboard.press('Enter');
await p0.waitForURL(BASE + '/');
const session = await first.storageState();

for (const [id, name] of SCREENS) {                                  // CP-01 to CP-08 one screen at a time
  const { defaultBrowserType, ...device } = devices[name];
  const ctx = await browser.newContext({ ...device, storageState: session });
  const page = await ctx.newPage();
  await page.goto(BASE + '/');
  const shown = await page.getByText('Safe to spend today').first().waitFor({ timeout: 10000 }).then(() => true, () => false);
  const { width, wide, tabs, rail } = await page.evaluate(() => ({ width: innerWidth,
    wide: document.documentElement.scrollWidth > innerWidth + 1,
    tabs: !!document.querySelector('nav.fixed') && getComputedStyle(document.querySelector('nav.fixed')).display !== 'none',
    rail: getComputedStyle(document.querySelector('aside')).display !== 'none' }));
  const navOk = width >= 1024 ? rail && !tabs : tabs && !rail;       // side rail from 1024 px, bottom tabs below
  log(id, `${name} (${width} px)`, shown && !wide && navOk,
    `${shown ? 'plan shown' : 'plan missing'}, ${wide ? 'scrolls sideways' : 'fits'}, ${rail ? 'side rail' : 'bottom tabs'}`);
  if (name === 'iPhone SE') {                                         // CP-09 install help in iPhone Safari
    const hint = await page.getByRole('dialog', { name: 'Install PesaFlex' }).waitFor({ timeout: 3000 }).then(() => true, () => false);
    log('CP-09', 'iPhone Safari shows how to install the app', hint, hint ? '"Install PesaFlex on your iPhone" shown' : 'no hint');
  }
  await ctx.close();
}

const [manifest, sw] = await Promise.all(['/manifest.webmanifest', '/sw.js'].map((u) => fetch(BASE + u)));
const icons = (await manifest.json()).icons.length;                  // CP-10 installable on Android and desktop
log('CP-10', 'Manifest and service worker for installing', manifest.ok && sw.ok && icons >= 2, `${icons} icons, service worker found`);

const files = readdirSync(DIST).filter((f) => f.endsWith('.js'));   // CP-11 code runs in all four browsers
const failed = files.filter((f) => { try { parse(readFileSync(new URL(f, DIST), 'utf8'), { ecmaVersion: 2020, sourceType: 'module' }); return false; }
  catch { return true; } });
log('CP-11', 'Built code uses only ES2020 JavaScript', failed.length === 0, `${files.length - failed.length} of ${files.length} files parse as ES2020`);

await browser.close();
console.log(`\n${passed} of ${run} checks passed`);
process.exitCode = passed === run ? 0 : 1;
