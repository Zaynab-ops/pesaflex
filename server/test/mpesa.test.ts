import { describe, expect, it } from 'vitest';
import { parseMpesaSms } from '../src/lib/mpesa.js';

/**
 * M-Pesa confirmation messages in the formats Safaricom sends (send money, Lipa na M-Pesa till and
 * paybill, received money, agent withdrawal, airtime). The set is built from those formats with
 * different amounts, names, dates and spacing; the target (Chapter Three) is that the amount and
 * the transaction code are read correctly from at least 95% of messages.
 */
const NAMES = ['JOHN KAMAU', 'MARY WANJIRU', 'BRIAN OTIENO', 'FAITH ACHIENG', 'KEVIN MUTUA'];
const TILLS = ['CAMPUS CAFE', 'NAIVAS SUPERMARKET KILIMANI', 'JAVA HOUSE', 'QUICKMART ROYSAMBU', 'USIU BOOKSHOP'];
const PAYBILLS = ['KPLC PREPAID', 'QWETU STUDENT RESIDENCES', 'ZUKU', 'SAFARICOM HOME FIBRE', 'HELB'];
const AMOUNTS = ['50.00', '350.00', '1,250.00', '12,000.00', '75.50'];

function code(i: number) { return `TK${String.fromCharCode(65 + (i % 26))}${(1_000_000 + i * 7919).toString(36).toUpperCase().padEnd(7, 'X').slice(0, 7)}`; }
type Case = { sms: string; code: string; cents: number; type: 'income' | 'expense'; counterparty: string | null; label: string };
const cents = (a: string) => Math.round(Number(a.replace(/,/g, '')) * 100);

export const CORPUS: Case[] = [];
for (let i = 0; i < 10; i++) {
  const a = AMOUNTS[i % 5]!; const d = `${(i % 27) + 1}/11/26`; const t = `${(i % 12) + 1}:${String((i * 7) % 60).padStart(2, '0')} ${i % 2 ? 'PM' : 'AM'}`;
  CORPUS.push({ label: 'send money', type: 'expense', counterparty: NAMES[i % 5]!, code: code(i), cents: cents(a),
    sms: `${code(i)} Confirmed. Ksh${a} sent to ${NAMES[i % 5]} 07${String(10000000 + i * 1234567).slice(0, 8)} on ${d} at ${t}. New M-PESA balance is Ksh2,410.00. Transaction cost, Ksh0.00. Amount you can transact within the day is 499,650.00.` });
  CORPUS.push({ label: 'buy goods (till)', type: 'expense', counterparty: TILLS[i % 5]!, code: code(i + 10), cents: cents(a),
    sms: `${code(i + 10)} Confirmed. Ksh${a} paid to ${TILLS[i % 5]}. on ${d} at ${t}.New M-PESA balance is Ksh1,050.00. Transaction cost, Ksh0.00.` });
  CORPUS.push({ label: 'pay bill', type: 'expense', counterparty: PAYBILLS[i % 5]!, code: code(i + 20), cents: cents(a),
    sms: `${code(i + 20)} Confirmed. Ksh${a} sent to ${PAYBILLS[i % 5]} for account ${4000 + i} on ${d} at ${t} New M-PESA balance is Ksh900.00. Transaction cost, Ksh0.00.` });
  CORPUS.push({ label: 'received', type: 'income', counterparty: NAMES[(i + 2) % 5]!, code: code(i + 30), cents: cents(a),
    sms: `${code(i + 30)} Confirmed.You have received Ksh${a} from ${NAMES[(i + 2) % 5]} 0722${String(100000 + i * 3333).slice(0, 6)} on ${d} at ${t} New M-PESA balance is Ksh5,600.00. Separate personal and business funds through Pochi la Biashara.` });
  CORPUS.push({ label: i % 2 ? 'withdrawal' : 'airtime', type: 'expense', counterparty: null, code: code(i + 40), cents: cents(a),
    sms: i % 2
      ? `${code(i + 40)} Confirmed.on ${d} at ${t}Withdraw Ksh${a} from 123456 - JUJA AGENT SHOP New M-PESA balance is Ksh300.00. Transaction cost, Ksh29.00.`
      : `${code(i + 40)} confirmed.You bought Ksh${a} of airtime on ${d} at ${t}.New M-PESA balance is Ksh800.00. Transaction cost, Ksh0.00.` });
}

describe('M-Pesa SMS parser (FR9)', () => {
  it('reads the amount and transaction code from at least 95% of messages', () => {
    const results = CORPUS.map((c) => ({ c, d: parseMpesaSms(c.sms) }));
    const ok = results.filter(({ c, d }) => d && d.amountCents === c.cents && d.mpesaCode === c.code);
    const rate = ok.length / CORPUS.length;
    console.log(`MPESA_PARSER ${ok.length}/${CORPUS.length} = ${(rate * 100).toFixed(1)}%`);
    for (const label of [...new Set(CORPUS.map((c) => c.label))]) {
      const set = results.filter((r) => r.c.label === label);
      console.log(`MPESA_FORMAT ${label}: ${set.filter(({ c, d }) => d && d.amountCents === c.cents && d.mpesaCode === c.code).length}/${set.length}, direction ${set.filter(({ c, d }) => d?.type === c.type).length}/${set.length}, counterparty ${set.filter(({ c, d }) => (d?.counterparty ?? null) === c.counterparty).length}/${set.length}`);
    }
    expect(rate).toBeGreaterThanOrEqual(0.95);
  });
  it('tells money in from money out', () => {
    const wrong = CORPUS.filter((c) => parseMpesaSms(c.sms)?.type !== c.type);
    expect(wrong).toEqual([]);
  });
  it('reads the date and time as Nairobi time', () => {
    const d = parseMpesaSms('TKA1234567 Confirmed. Ksh350.00 paid to CAMPUS CAFE. on 18/11/26 at 1:15 PM.New M-PESA balance is Ksh1,050.00.');
    expect(d!.occurredAt).toBe('2026-11-18T10:15:00.000Z');
  });
  it('rejects text that is not an M-Pesa confirmation', () => {
    expect(parseMpesaSms('Hello, please send me Ksh 500 for lunch')).toBeNull();
    expect(parseMpesaSms('TKA1234567 Confirmed. You have no balance.')).toBeNull();
    expect(parseMpesaSms('TKA1234567 Confirmed. Ksh0.00 sent to X on 1/1/26 at 1:00 PM')).toBeNull();
  });
});
