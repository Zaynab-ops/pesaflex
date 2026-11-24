/**
 * Receipt OCR evaluation: reads every receipt in test/fixtures/receipts with the same code the API
 * uses and compares merchant, total and date with expected.json. The receipts are generated
 * images (different shops, fonts, tilt and blur), not phone photos of real paper receipts.
 * Usage: npx tsx scripts/ocr-eval.ts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { readReceipt, stopOcr } from '../src/lib/ocr.js';

const dir = new URL('../test/fixtures/receipts/', import.meta.url);
const expected = JSON.parse(readFileSync(new URL('expected.json', dir), 'utf8')) as { file: string; merchant: string; totalCents: number; date: string; rotation: number; blur: number }[];
const rows = [];
for (const e of expected) {
  const t0 = Date.now();
  const r = await readReceipt(readFileSync(new URL(e.file, dir)), 'image/jpeg');
  const ms = Date.now() - t0;
  const row = {
    file: e.file, rotation: e.rotation, blur: e.blur, ms,
    merchant: r.merchant, merchantOk: (r.merchant ?? '').toUpperCase().includes(e.merchant),
    total: r.totalCents, totalOk: r.totalCents === e.totalCents, expectedTotal: e.totalCents,
    date: r.date, dateOk: r.date === e.date, expectedDate: e.date, confidence: r.confidence,
  };
  rows.push(row);
  console.log(`${e.file} merchant ${row.merchantOk ? 'OK' : 'X'} (${r.merchant}) total ${row.totalOk ? 'OK' : 'X'} (${r.totalCents}/${e.totalCents}) date ${row.dateOk ? 'OK' : 'X'} (${r.date}/${e.date}) ${ms} ms`);
}
const pct = (k: 'merchantOk' | 'totalOk' | 'dateOk') => Math.round((rows.filter((r) => r[k]).length / rows.length) * 1000) / 10;
const summary = { receipts: rows.length, merchant: pct('merchantOk'), total: pct('totalOk'), date: pct('dateOk'),
  allThree: Math.round((rows.filter((r) => r.merchantOk && r.totalOk && r.dateOk).length / rows.length) * 1000) / 10,
  medianMs: [...rows.map((r) => r.ms)].sort((a, b) => a - b)[Math.floor(rows.length / 2)] };
console.log(summary);
writeFileSync(new URL('../ml/output/ocr-eval.json', import.meta.url), JSON.stringify({ summary, rows }, null, 2));
await stopOcr();
