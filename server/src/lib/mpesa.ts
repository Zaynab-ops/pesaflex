import type { MpesaDraft } from '../../../shared/schemas.js';

/**
 * Turn a pasted M-Pesa confirmation SMS into a draft transaction.
 * Nothing is saved here: the student reviews the draft, picks a category and submits it.
 */
export function parseMpesaSms(sms: string): MpesaDraft | null {
  const text = sms.replace(/\s+/g, ' ').trim();
  const code = text.match(/^([A-Z0-9]{10})\s+Confirmed/i)?.[1]?.toUpperCase();
  const amount = text.match(/Ksh\s?([\d,]+(?:\.\d{1,2})?)/i)?.[1];
  if (!code || !amount) return null;
  const amountCents = Math.round(Number(amount.replace(/,/g, '')) * 100);
  if (!Number.isFinite(amountCents) || amountCents <= 0) return null;

  const received = /you have received|received Ksh/i.test(text);
  let counterparty: string | null = null;
  const m = received
    ? text.match(/from\s+(.+?)(?:\s+\d{10,12})?\s+on\s/i)
    : text.match(/(?:sent to|paid to)\s+(.+?)(?:\.|\s+\d{10,12}|\s+for account)?\s+on\s/i);
  // pay bill messages add "for account 1234" after the business name
  if (m?.[1]) counterparty = m[1].replace(/\s+for account.*$/i, '').replace(/\.$/, '').slice(0, 60);

  // date like 12/11/26 at 2:15 PM (East Africa Time)
  let occurredAt = new Date().toISOString();
  const dt = text.match(/on\s+(\d{1,2})\/(\d{1,2})\/(\d{2,4})\s+at\s+(\d{1,2}):(\d{2})\s*(AM|PM)/i);
  if (dt) {
    const [, d, mo, y, h, mi, ap] = dt;
    let hour = Number(h) % 12;
    if (ap!.toUpperCase() === 'PM') hour += 12;
    const year = Number(y) < 100 ? 2000 + Number(y) : Number(y);
    const utc = Date.UTC(year, Number(mo) - 1, Number(d), hour - 3, Number(mi));
    if (!Number.isNaN(utc) && utc <= Date.now() + 5 * 60_000) occurredAt = new Date(utc).toISOString();
  }
  return { type: received ? 'income' : 'expense', amountCents, mpesaCode: code, occurredAt, counterparty, tag: 'MPESA' };
}
