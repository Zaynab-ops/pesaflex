import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';

/** Single-service hosting: the API server also delivers the built web app (Render, one address). */
describe('serving the web app from the API server', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pesaflex-web-'));
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>PesaFlex</title><div id="root"></div>');
  writeFileSync(join(dir, 'assets', 'index-abc123.js'), 'console.log(1)');
  writeFileSync(join(dir, 'sw.js'), 'self.addEventListener("fetch", () => {})');
  process.env.WEB_DIST = dir;
  const app = createApp({ webApp: true });

  it('returns the app for page addresses, with the app\'s security headers', async () => {
    for (const url of ['/', '/plan', '/admin/users', '/groups/123']) {
      const res = await request(app).get(url);
      expect(res.status, url).toBe(200);
      expect(res.text).toContain('<div id="root">');
      expect(res.headers['content-security-policy']).toContain("script-src 'self'");
      expect(res.headers['x-frame-options']).toBe('DENY');
      expect(res.headers['cache-control']).toBe('no-cache');
    }
  });
  it('caches hashed files for a year and checks the service worker every time', async () => {
    expect((await request(app).get('/assets/index-abc123.js')).headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect((await request(app).get('/sw.js')).headers['cache-control']).toBe('no-cache');
  });
  it('answers 404 for a missing file instead of returning the app', async () => {
    expect((await request(app).get('/assets/missing.js')).status).toBe(404);
  });
  it('leaves the API untouched, with its own deny-all policy', async () => {
    const res = await request(app).get('/api/health');
    expect(res.body).toEqual({ ok: true });
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
    expect((await request(app).get('/api/nothing-here')).status).toBe(404);
  });
});
