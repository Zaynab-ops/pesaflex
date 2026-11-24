import type { RequestHandler } from 'express';

/** In-memory request/error counters per minute for the last 15 minutes (system health card). */
const WINDOW = 15;
const buckets = new Map<number, { total: number; errors: number }>();
const started = Date.now();

export const trackRequests: RequestHandler = (_req, res, next) => {
  res.on('finish', () => {
    const minute = Math.floor(Date.now() / 60_000);
    const b = buckets.get(minute) ?? { total: 0, errors: 0 };
    b.total += 1;
    if (res.statusCode >= 500) b.errors += 1;
    buckets.set(minute, b);
    for (const k of buckets.keys()) if (k <= minute - WINDOW) buckets.delete(k);
  });
  next();
};

export function health() {
  const now = Math.floor(Date.now() / 60_000);
  let total = 0, errors = 0;
  for (const [k, b] of buckets) if (k > now - WINDOW) { total += b.total; errors += b.errors; }
  return { requestsLast15m: total, errorRate: total ? errors / total : 0, uptimeSeconds: Math.round((Date.now() - started) / 1000) };
}
