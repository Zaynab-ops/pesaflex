/**
 * Adapter for Safaricom's M-Pesa Daraja API (NFR9: external providers sit behind adapters).
 *
 *  - STK Push (Lipa na M-Pesa Online): asks the student's phone for their M-PESA PIN, for group
 *    contributions and loan repayments. PesaFlex never sees or stores the PIN (NFR3).
 *  - B2C (Business to Customer): sends money from the group's shortcode, for loan payouts and
 *    merry-go-round payouts.
 *
 * Money only counts when Safaricom's callback confirms it. In DARAJA_MODE=simulate no request leaves
 * the server: a fake callback with the same shape arrives after DARAJA_SIM_DELAY_MS, so the whole
 * flow can be demonstrated and tested without credentials. Simulated payments are marked as such.
 */
import { randomBytes } from 'node:crypto';
import { env } from '../config/env.js';

export type DarajaMode = 'off' | 'simulate' | 'sandbox' | 'production';
export const darajaMode = (): DarajaMode => env.darajaMode;
export const darajaEnabled = () => env.darajaMode !== 'off';
const BASE = () => (env.darajaMode === 'production' ? 'https://api.safaricom.co.ke' : 'https://sandbox.safaricom.co.ke');

/** The result of a payment, from a real or simulated callback, in one shape. */
export interface PaymentResult {
  providerRef: string;           // CheckoutRequestID or ConversationID
  success: boolean;
  resultCode: number;
  resultDesc: string;
  receipt: string | null;        // M-Pesa receipt, e.g. "SJK4H7XY2P"
  amountCents: number | null;
}

/** +254712345678 -> 254712345678 (the format Daraja expects). */
export const darajaPhone = (phone: string) => phone.replace(/^\+/, '');

/** Nairobi time as YYYYMMDDHHmmss, used in the STK password. */
export function timestamp(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Nairobi', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}${p.month}${p.day}${p.hour === '24' ? '00' : p.hour}${p.minute}${p.second}`;
}
export const stkPassword = (shortcode: string, passkey: string, ts: string) => Buffer.from(`${shortcode}${passkey}${ts}`).toString('base64');

// ---------------------------------------------------------------- OAuth token (cached until shortly before expiry)
let token: { value: string; until: number } | null = null;
async function accessToken() {
  if (token && Date.now() < token.until) return token.value;
  const basic = Buffer.from(`${env.DARAJA_CONSUMER_KEY}:${env.DARAJA_CONSUMER_SECRET}`).toString('base64');
  const r = await fetch(`${BASE()}/oauth/v1/generate?grant_type=client_credentials`, { headers: { Authorization: `Basic ${basic}` }, signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error(`Daraja authentication failed (HTTP ${r.status})`);
  const j = (await r.json()) as { access_token: string; expires_in: string };
  token = { value: j.access_token, until: Date.now() + (Number(j.expires_in) - 60) * 1000 };
  return token.value;
}
async function post<T>(path: string, body: unknown): Promise<T> {
  const r = await fetch(`${BASE()}${path}`, {
    method: 'POST', headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(20_000),
  });
  const j = (await r.json().catch(() => ({}))) as T & { errorMessage?: string };
  if (!r.ok) throw new Error(`M-Pesa refused the request: ${j.errorMessage ?? `HTTP ${r.status}`}`);
  return j;
}
const callback = (kind: string) => `${env.DARAJA_CALLBACK_URL!.replace(/\/$/, '')}/api/payments/daraja/${kind}/${env.DARAJA_CALLBACK_TOKEN}`;

// ---------------------------------------------------------------- simulation
type Settle = (r: PaymentResult) => Promise<void>;
let settleHandler: Settle | null = null;
/** payments.ts registers how a result is applied; simulated callbacks go through the same code as real ones. */
export const onPaymentResult = (fn: Settle) => { settleHandler = fn; };
const simRef = (prefix: string) => `${prefix}_SIM_${randomBytes(6).toString('hex').toUpperCase()}`;
const simReceipt = () => `S${randomBytes(5).toString('hex').toUpperCase().slice(0, 9)}`;
/** Sandbox test number that "cancels" the prompt, so the failure path can be shown too. */
export const SIM_CANCEL_PHONE = '254700000001';
/** Returns a starter: the caller saves the reference first, then lets the simulated callback run. */
function simulate(providerRef: string, amountCents: number, phone: string) {
  return () => setTimeout(() => {
    const cancelled = phone === SIM_CANCEL_PHONE;
    void settleHandler?.({
      providerRef, success: !cancelled, resultCode: cancelled ? 1032 : 0,
      resultDesc: cancelled ? 'Request cancelled by user' : 'The service request is processed successfully.',
      receipt: cancelled ? null : simReceipt(), amountCents: cancelled ? null : amountCents,
    }).catch((e) => console.error('[daraja:simulate]', e));
  }, env.DARAJA_SIM_DELAY_MS);
}

// ---------------------------------------------------------------- STK Push
export async function stkPush(i: { phone: string; amountCents: number; reference: string; description: string }) {
  const phone = darajaPhone(i.phone);
  if (env.darajaMode === 'off') throw new Error('M-Pesa payments are not switched on');
  if (env.darajaMode === 'simulate') {
    const ref = simRef('ws_CO');
    return { providerRef: ref, customerMessage: 'Simulated: no real prompt is sent and no money moves.', afterSaved: simulate(ref, i.amountCents, phone) };
  }
  const ts = timestamp();
  const j = await post<{ CheckoutRequestID: string; ResponseCode: string; CustomerMessage: string }>('/mpesa/stkpush/v1/processrequest', {
    BusinessShortCode: env.DARAJA_SHORTCODE, Password: stkPassword(env.DARAJA_SHORTCODE!, env.DARAJA_PASSKEY!, ts), Timestamp: ts,
    TransactionType: 'CustomerPayBillOnline', Amount: i.amountCents / 100, PartyA: phone, PartyB: env.DARAJA_SHORTCODE, PhoneNumber: phone,
    CallBackURL: callback('stk'), AccountReference: i.reference.slice(0, 12), TransactionDesc: i.description.slice(0, 13),
  });
  if (j.ResponseCode !== '0') throw new Error(`M-Pesa did not accept the request: ${j.CustomerMessage}`);
  return { providerRef: j.CheckoutRequestID, customerMessage: j.CustomerMessage, afterSaved: undefined };
}

// ---------------------------------------------------------------- B2C payout
export async function b2cPayout(i: { phone: string; amountCents: number; remarks: string; occasion: string }) {
  const phone = darajaPhone(i.phone);
  if (env.darajaMode === 'off') throw new Error('M-Pesa payments are not switched on');
  if (env.darajaMode === 'simulate') {
    const ref = simRef('AG');
    return { providerRef: ref, afterSaved: simulate(ref, i.amountCents, phone) };
  }
  if (!env.DARAJA_B2C_SHORTCODE || !env.DARAJA_B2C_INITIATOR || !env.DARAJA_B2C_SECURITY_CREDENTIAL) {
    throw new Error('M-Pesa payouts need DARAJA_B2C_SHORTCODE, DARAJA_B2C_INITIATOR and DARAJA_B2C_SECURITY_CREDENTIAL');
  }
  const j = await post<{ ConversationID: string; ResponseCode: string; ResponseDescription: string }>('/mpesa/b2c/v3/paymentrequest', {
    OriginatorConversationID: randomBytes(12).toString('hex'), InitiatorName: env.DARAJA_B2C_INITIATOR,
    SecurityCredential: env.DARAJA_B2C_SECURITY_CREDENTIAL, CommandID: 'BusinessPayment', Amount: i.amountCents / 100,
    PartyA: env.DARAJA_B2C_SHORTCODE, PartyB: phone, Remarks: i.remarks.slice(0, 100),
    QueueTimeOutURL: callback('b2c-timeout'), ResultURL: callback('b2c-result'), Occasion: i.occasion.slice(0, 100),
  });
  if (j.ResponseCode !== '0') throw new Error(`M-Pesa did not accept the payout: ${j.ResponseDescription}`);
  return { providerRef: j.ConversationID, afterSaved: undefined };
}

// ---------------------------------------------------------------- callbacks -> PaymentResult
type Item = { Name: string; Value?: string | number };
export function parseStkCallback(body: unknown): PaymentResult | null {
  const cb = (body as { Body?: { stkCallback?: Record<string, unknown> } })?.Body?.stkCallback;
  if (!cb || typeof cb.CheckoutRequestID !== 'string') return null;
  const items = ((cb.CallbackMetadata as { Item?: Item[] } | undefined)?.Item ?? []);
  const get = (n: string) => items.find((x) => x.Name === n)?.Value;
  const code = Number(cb.ResultCode);
  const amount = get('Amount');
  return {
    providerRef: cb.CheckoutRequestID, success: code === 0, resultCode: code, resultDesc: String(cb.ResultDesc ?? ''),
    receipt: (get('MpesaReceiptNumber') as string | undefined) ?? null, amountCents: amount === undefined ? null : Math.round(Number(amount) * 100),
  };
}
export function parseB2cResult(body: unknown): PaymentResult | null {
  const r = (body as { Result?: Record<string, unknown> })?.Result;
  if (!r || typeof r.ConversationID !== 'string') return null;
  const params = ((r.ResultParameters as { ResultParameter?: { Key: string; Value: string | number }[] } | undefined)?.ResultParameter ?? []);
  const get = (k: string) => params.find((x) => x.Key === k)?.Value;
  const code = Number(r.ResultCode);
  const amount = get('TransactionAmount');
  return {
    providerRef: r.ConversationID, success: code === 0, resultCode: code, resultDesc: String(r.ResultDesc ?? ''),
    receipt: (r.TransactionID as string | undefined) ?? (get('TransactionReceipt') as string | undefined) ?? null,
    amountCents: amount === undefined ? null : Math.round(Number(amount) * 100),
  };
}
