import type { NextFunction, Request, Response } from 'express';
import type { ZodTypeAny } from 'zod';
import { badRequest } from '../lib/http.js';

type Parts = { body?: ZodTypeAny; query?: ZodTypeAny; params?: ZodTypeAny };

/**
 * Validates and *replaces* body/query/params with the parsed values, so handlers only
 * ever see typed, trimmed, bounded data. Unknown keys are rejected by the .strict() schemas.
 */
export function validate(parts: Parts) {
  return (req: Request, _res: Response, next: NextFunction) => {
    for (const key of ['params', 'query', 'body'] as const) {
      const schema = parts[key];
      if (!schema) continue;
      const result = schema.safeParse(req[key] ?? {});
      if (!result.success) {
        return next(badRequest('Invalid input', result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }))));
      }
      Object.defineProperty(req, key, { value: result.data, writable: true, configurable: true, enumerable: true });
    }
    next();
  };
}
