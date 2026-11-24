import { timingSafeEqual } from 'node:crypto';
import express, { Router, type NextFunction, type Request, type Response } from 'express';
import { env } from '../config/env.js';
import { parseB2cResult, parseStkCallback } from '../lib/daraja.js';
import { notFound } from '../lib/http.js';
import { notify } from '../lib/notify.js';
import { settlePayment } from '../lib/payments.js';

/**
 * Safaricom's Daraja callbacks. Mounted before the CSRF guard (Safaricom cannot send our custom
 * header) and outside the student session. Daraja does not sign callbacks, so the URL carries a
 * long secret token that only Safaricom was given; a wrong token gets a plain 404. The handler
 * always answers Safaricom with ResultCode 0 once the body is understood, and applying a result
 * twice has no effect (see settlePayment).
 */
export const paymentsRouter = Router();
paymentsRouter.use(express.json({ limit: '32kb' }));

function checkToken(req: Request, _res: Response, next: NextFunction) {
  const want = Buffer.from(env.DARAJA_CALLBACK_TOKEN ?? '');
  const got = Buffer.from(String(req.params.token ?? ''));
  if (!want.length || want.length !== got.length || !timingSafeEqual(want, got)) return next(notFound());
  next();
}
const ack = (res: Response) => res.json({ ResultCode: 0, ResultDesc: 'Accepted' });

paymentsRouter.post('/daraja/stk/:token', checkToken, async (req, res, next) => {
  try {
    const r = parseStkCallback(req.body);
    if (!r) return res.status(400).json({ ResultCode: 1, ResultDesc: 'Unrecognised callback' });
    await settlePayment(r);
    ack(res);
  } catch (e) { next(e); }
});

paymentsRouter.post('/daraja/b2c-result/:token', checkToken, async (req, res, next) => {
  try {
    const r = parseB2cResult(req.body);
    if (!r) return res.status(400).json({ ResultCode: 1, ResultDesc: 'Unrecognised callback' });
    await settlePayment(r);
    ack(res);
  } catch (e) { next(e); }
});

/** Safaricom gave up waiting: the payout stays pending and staff are told to check it. */
paymentsRouter.post('/daraja/b2c-timeout/:token', checkToken, async (req, res) => {
  const id = (req.body as { Result?: { ConversationID?: string } })?.Result?.ConversationID ?? 'unknown';
  await notify({ kind: 'failed_transaction', severity: 'warning', title: 'M-Pesa payout timed out', body: `ConversationID ${id}. Check it in the Daraja portal before retrying.` });
  ack(res);
});
