import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Express } from 'express';
import { env } from '../config/env.js';

/**
 * Serves the built web app (client/dist) from the API server, so one service on one address delivers both
 * the student app, the admin portal and the API. Used when the app is hosted on a single server such as
 * Render; in development Vite serves the app instead.
 */
const here = dirname(fileURLToPath(import.meta.url));
const candidates = () => [
  process.env.WEB_DIST,
  join(here, '../../../../../client/dist'), // compiled: server/dist/server/src/lib
  join(here, '../../../client/dist'),       // source:   server/src/lib
  resolve(process.cwd(), '../client/dist'),
  resolve(process.cwd(), 'client/dist'),
].filter(Boolean) as string[];

export function webAppDir(): string | null {
  return candidates().find((d) => existsSync(join(d, 'index.html'))) ?? null;
}

// The same policy the app is tested with in vite.config.ts (the API keeps its own deny-all policy).
const CSP = [
  "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://*.tile.openstreetmap.org", "font-src 'self'", "connect-src 'self'",
  "manifest-src 'self'", "worker-src 'self'", "object-src 'none'", "base-uri 'self'", "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

export function serveWebApp(app: Express): string | null {
  const dir = webAppDir();
  if (!dir) return null;
  app.use((req, res, next) => {
    if (req.path.startsWith('/api')) return next();
    res.setHeader('Content-Security-Policy', CSP);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(self), geolocation=(self), microphone=()');
    if (env.isProd) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    next();
  });
  app.use(express.static(dir, {
    index: false,
    dotfiles: 'ignore',
    setHeaders(res, path) {
      // file names under /assets contain a content hash, so they never change; everything else is checked each time
      res.setHeader('Cache-Control', /[\\/]assets[\\/]/.test(path) ? 'public, max-age=31536000, immutable' : 'no-cache');
    },
  }));
  // any other page address (/, /plan, /admin/users …) is handled by the app's own router
  app.get(/^(?!\/api(\/|$)).*/, (req, res, next) => {
    if (/\.[a-z0-9]+$/i.test(req.path)) return next(); // a missing file is a 404, not the app
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(join(dir, 'index.html'));
  });
  return dir;
}
