/**
 * Receipt scanning (FR10). With MINDEE_API_KEY set, the photo goes to Mindee's receipt API, as
 * planned. Without it, the server reads the receipt itself with Tesseract (open source, runs
 * locally, nothing leaves the server) and pulls out the merchant, date and total with the rules in
 * parseReceiptText. Either way the student checks and can edit every field before saving.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { env } from '../config/env.js';

export interface ReceiptFields { merchant: string | null; totalCents: number | null; date: string | null; confidence: number; provider: 'mindee' | 'tesseract'; text?: string }

// ---------------------------------------------------------------- encryption at rest (NFR4)
function key() {
  if (env.RECEIPT_KEY) {
    const k = Buffer.from(env.RECEIPT_KEY, 'base64');
    if (k.length !== 32) throw new Error('RECEIPT_KEY must be 32 bytes, base64-encoded');
    return k;
  }
  if (env.isProd) throw new Error('RECEIPT_KEY is required in production to store receipt images');
  return createHash('sha256').update('pesaflex-development-receipt-key').digest(); // development and tests only
}
export function encrypt(data: Buffer) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  const enc = Buffer.concat([c.update(data), c.final()]);
  return { enc, iv, tag: c.getAuthTag() };
}
export function decrypt(enc: Buffer, iv: Buffer, tag: Buffer) {
  const d = createDecipheriv('aes-256-gcm', key(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]);
}

/** Checks the file really is an image by its first bytes, not by what the browser claims. */
export function sniffImage(b: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length > 12 && b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return null;
}

// ---------------------------------------------------------------- reading the text of a receipt
const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const amountOf = (s: string) => {
  const m = s.replace(/[oO](?=\d)|(?<=\d)[oO]/g, '0').match(/(\d{1,3}(?:[,\s]\d{3})+|\d+)(?:[.,](\d{2}))?\s*$/);
  if (!m) return null;
  const whole = Number(m[1]!.replace(/[,\s]/g, ''));
  return Number.isFinite(whole) ? whole * 100 + Number(m[2] ?? 0) : null;
};

/** Merchant (first real line), date and total from OCR text. */
export function parseReceiptText(text: string): Omit<ReceiptFields, 'provider' | 'confidence'> {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 1);
  // merchant: first line that is mostly letters and is not a header such as "RECEIPT" or "TAX INVOICE"
  const merchant = lines.slice(0, 6).find((l) => {
    const letters = (l.match(/[a-z]/gi) ?? []).length;
    return letters >= 3 && letters / l.length > 0.55 && !/^(cash\s*sale|receipt|tax\s*invoice|invoice|welcome|tel|pin|vat|till)\b/i.test(l);
  })?.replace(/[^A-Za-z0-9&'. -]/g, '').trim() ?? null;

  // total: prefer a line that says TOTAL (not SUBTOTAL), else AMOUNT/CASH/PAID, else the largest money amount
  const moneyLine = /(?:ksh|kes)?\s*(\d[\d,\s]*[.,]\d{2}|\d[\d,]*)\s*$/i;
  const amounts = (keep: (l: string) => boolean) =>
    lines.filter((l) => keep(l) && moneyLine.test(l)).map(amountOf).filter((x): x is number => x !== null && x > 0);
  const notSub = (l: string) => !/sub\s*-?\s*total/i.test(l);
  let totalCents: number | null =
    amounts((l) => /grand\s*total/i.test(l)).at(-1)
    ?? amounts((l) => /\btotal\b/i.test(l) && notSub(l)).at(-1)
    ?? amounts((l) => /\b(amount\s*due|amount|cash|paid|m-?pesa)\b/i.test(l) && !/change/i.test(l)).at(-1)
    ?? null;
  if (totalCents === null) {
    const all = amounts((l) => /\d[.,]\d{2}\s*$/.test(l));
    totalCents = all.length ? Math.max(...all) : null;
  }

  // date: 19/11/2026, 19-11-26, 2026-11-19 or 19 Nov 2026 (day first, as on Kenyan receipts)
  let date: string | null = null;
  const iso = text.match(/\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/);
  const dmy = text.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b/);
  const named = text.match(/\b(\d{1,2})[\s-]*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[\s,-]*(\d{2,4})\b/i);
  const make = (y: number, mo: number, d: number) => {
    if (y < 100) y += 2000;
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    const s = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    return new Date(`${s}T00:00:00Z`).toISOString().startsWith(s) ? s : null;
  };
  if (iso) date = make(+iso[1]!, +iso[2]!, +iso[3]!);
  if (!date && named) date = make(+named[3]!, MONTHS[named[2]!.toLowerCase().slice(0, 3)]!, +named[1]!);
  if (!date && dmy) date = make(+dmy[3]!, +dmy[2]!, +dmy[1]!);
  return { merchant, totalCents, date };
}

// ---------------------------------------------------------------- providers
async function mindee(image: Buffer, mime: string): Promise<ReceiptFields> {
  const form = new FormData();
  form.append('document', new Blob([new Uint8Array(image)], { type: mime }), 'receipt');
  const r = await fetch('https://api.mindee.net/v1/products/mindee/expense_receipts/v5/predict', {
    method: 'POST', headers: { Authorization: `Token ${env.MINDEE_API_KEY}` }, body: form, signal: AbortSignal.timeout(30_000),
  });
  if (!r.ok) throw new Error(`Mindee could not read the receipt (HTTP ${r.status})`);
  const j = (await r.json()) as { document?: { inference?: { prediction?: Record<string, { value?: unknown; confidence?: number }> } } };
  const p = j.document?.inference?.prediction ?? {};
  const total = typeof p.total_amount?.value === 'number' ? Math.round((p.total_amount.value as number) * 100) : null;
  const conf = [p.total_amount?.confidence, p.date?.confidence, p.supplier_name?.confidence].filter((x): x is number => typeof x === 'number');
  return {
    provider: 'mindee', merchant: (p.supplier_name?.value as string | undefined) ?? null, totalCents: total,
    date: (p.date?.value as string | undefined) ?? null, confidence: conf.length ? conf.reduce((a, b) => a + b, 0) / conf.length : 0,
  };
}

type TWorker = { recognize: (img: Buffer) => Promise<{ data: { text: string; confidence: number } }>; terminate: () => Promise<unknown> };
let worker: Promise<TWorker> | null = null;
async function tesseract(image: Buffer): Promise<ReceiptFields> {
  worker ??= (async () => {
    const { createWorker } = await import('tesseract.js');
    // the English model ships as an npm package, so nothing is downloaded at run time
    const require = createRequire(import.meta.url);
    const langPath = join(dirname(require.resolve('@tesseract.js-data/eng/package.json')), '4.0.0_best_int');
    return createWorker('eng', 1, { langPath, cacheMethod: 'none', gzip: true }) as unknown as Promise<TWorker>;
  })();
  const { data } = await (await worker).recognize(image);
  const fields = parseReceiptText(data.text);
  const found = [fields.merchant, fields.totalCents, fields.date].filter((x) => x !== null).length;
  return { provider: 'tesseract', ...fields, confidence: Math.round((data.confidence / 100) * (found / 3) * 1000) / 1000, text: data.text };
}
export async function stopOcr() { if (worker) { await (await worker).terminate(); worker = null; } }

export const ocrProvider = () => (env.MINDEE_API_KEY ? 'mindee' : 'tesseract');
export async function readReceipt(image: Buffer, mime: string): Promise<ReceiptFields> {
  if (env.MINDEE_API_KEY) {
    try { return await mindee(image, mime); } catch (e) { console.warn('[ocr] Mindee failed, reading locally:', (e as Error).message); }
  }
  return tesseract(image);
}
