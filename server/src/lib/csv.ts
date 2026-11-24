/**
 * CSV writer. Every field is quoted, and values that a spreadsheet would treat as a formula
 * (starting with = + - @ tab or carriage return) are prefixed with an apostrophe (CSV injection).
 */
export function csvField(v: unknown): string {
  let s = v === null || v === undefined ? '' : v instanceof Date ? v.toISOString() : String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}
export function toCsv<T>(rows: T[], columns: { header: string; value: (r: T) => unknown }[]): string {
  const head = columns.map((c) => csvField(c.header)).join(',');
  const body = rows.map((r) => columns.map((c) => csvField(c.value(r))).join(','));
  return '﻿' + [head, ...body].join('\r\n') + '\r\n'; // BOM so Excel opens UTF-8 correctly
}
export const kesValue = (cents: number) => (cents / 100).toFixed(2);
