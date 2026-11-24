import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env.js';
import { HttpError } from '../lib/http.js';
import { notify } from '../lib/notify.js';

export function notFoundHandler(_req: Request, res: Response) {
  res.status(404).json({ error: { code: 'not_found', message: 'Not found' } });
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
  }
  // body-parser errors (bad JSON, body too large)
  const e = err as { type?: string; status?: number };
  if (e?.type === 'entity.parse.failed') return res.status(400).json({ error: { code: 'bad_json', message: 'Malformed JSON' } });
  if (e?.type === 'entity.too.large') return res.status(413).json({ error: { code: 'too_large', message: 'Request too large' } });
  // Postgres unique violation
  if ((err as { code?: string })?.code === '23505') {
    return res.status(409).json({ error: { code: 'conflict', message: 'That record already exists' } });
  }
  if (env.NODE_ENV !== 'test') console.error(`[${req.method} ${req.originalUrl}]`, err);
  void notify({
    kind: 'system_error', severity: 'critical', title: 'Server error',
    body: `${req.method} ${req.originalUrl.split('?')[0]} failed. Details are in the server log.`,
    throttle: { key: `err:${req.method}:${req.baseUrl}${req.path}`, minutes: 15 },
  });
  res.status(500).json({ error: { code: 'internal', message: 'Something went wrong' } }); // no stack traces to clients
}
