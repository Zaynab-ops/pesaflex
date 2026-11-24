import { chromium } from 'playwright';
import lighthouse from 'lighthouse';
import fs from 'node:fs';
const base = 'http://localhost:4173';
const ctx = await chromium.launchPersistentContext('.lighthouse-profile', { args: ['--remote-debugging-port=9223'], headless: true });
const p = await ctx.newPage();
await p.goto(base + '/login');
await p.evaluate(() => localStorage.setItem('pesaflex.installHint.dismissed', '1'));
await p.fill('input[type=email]', 'wanjiku@pesaflex.test'); await p.fill('input[type=password]', 'Passw0rd!demo');
await p.locator('form button').filter({ hasText: /sign in/i }).first().click();
await p.waitForURL(base + '/');
const results = {};
const profiles = {
  '3g': { rttMs: 300, throughputKbps: 700, cpuSlowdownMultiplier: 4, requestLatencyMs: 300 * 3.75, downloadThroughputKbps: 700 * 0.9, uploadThroughputKbps: 700 * 0.9 },
  'slow4g': undefined,
};
for (const [name, throttling] of Object.entries(profiles)) {
  for (const [path, cold] of [['/', true], ['/', false], ['/plan', true], ['/add', true]]) {
    const r = await lighthouse(base + path, { port: 9223, output: 'json', logLevel: 'error', disableStorageReset: !cold, onlyCategories: ['performance', 'accessibility', 'best-practices'],
      formFactor: 'mobile', screenEmulation: { mobile: true, width: 360, height: 740, deviceScaleFactor: 2.625, disabled: false },
      ...(throttling ? { throttlingMethod: 'simulate', throttling } : {}) });
    const a = r.lhr.audits;
    const key = `${name} ${path} ${cold ? 'first visit' : 'repeat visit'}`;
    results[key] = {
      performance: Math.round(r.lhr.categories.performance.score * 100), accessibility: Math.round(r.lhr.categories.accessibility.score * 100),
      bestPractices: Math.round(r.lhr.categories['best-practices'].score * 100),
      fcp: a['first-contentful-paint'].displayValue, lcp: a['largest-contentful-paint'].displayValue, tti: a['interactive']?.displayValue,
      tbt: a['total-blocking-time'].displayValue, cls: a['cumulative-layout-shift'].displayValue, speedIndex: a['speed-index'].displayValue,
      transferKB: Math.round(a['total-byte-weight'].numericValue / 1024),
      finalUrl: r.lhr.finalDisplayedUrl,
    };
    console.log(key, JSON.stringify(results[key]));
    if (name === '3g' && path === '/' && cold) fs.writeFileSync('lh-3g-home.html', (await lighthouse(base + path, { port: 9223, output: 'html', logLevel: 'error', disableStorageReset: false, onlyCategories: ['performance'], formFactor: 'mobile', screenEmulation: { mobile: true, width: 360, height: 740, deviceScaleFactor: 2.625, disabled: false }, throttlingMethod: 'simulate', throttling })).report);
  }
}
fs.writeFileSync('lighthouse.json', JSON.stringify(results, null, 2));
await ctx.close();
