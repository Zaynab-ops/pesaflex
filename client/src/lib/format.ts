/** Money is kept in integer cents everywhere and only formatted at the edge. */
const kes0 = new Intl.NumberFormat('en-KE', { style: 'currency', currency: 'KES', maximumFractionDigits: 0 });
const kes2 = new Intl.NumberFormat('en-KE', { style: 'currency', currency: 'KES', minimumFractionDigits: 2 });
const compact = new Intl.NumberFormat('en-KE', { notation: 'compact', maximumFractionDigits: 1 });

export const kes = (cents: number, decimals = false) =>
  (decimals ? kes2 : kes0).format(cents / 100).replace(/^(-?)\s*(KES|Ksh)\s*/, '$1KSh ');
export const kesCompact = (cents: number) => `KSh ${compact.format(cents / 100)}`;
/** "1,250" or "1250.50" typed by a student -> cents, or null if not a valid amount. */
export function toCents(input: string): number | null {
  const s = input.replace(/[,\s]/g, '').replace(/^ksh/i, '');
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(s)) return null;
  return Math.round(Number(s) * 100);
}
export const pct = (x: number) => `${(x * 100).toFixed(x < 0.01 && x > 0 ? 2 : 1)}%`;

const TZ = 'Africa/Nairobi';
export const currentMonth = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit' }).format(new Date());
export function shiftMonth(month: string, by: number) {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}
export const monthLabel = (month: string, style: 'long' | 'short' = 'long') => {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Intl.DateTimeFormat('en-KE', { month: style, year: style === 'long' ? 'numeric' : '2-digit', timeZone: 'UTC' })
    .format(new Date(Date.UTC(y, m - 1, 15)));
};
export const dateTime = (iso: string | null) =>
  iso ? new Intl.DateTimeFormat('en-KE', { dateStyle: 'medium', timeStyle: 'short', timeZone: TZ }).format(new Date(iso)) : '—';
export const date = (iso: string | null) =>
  iso ? new Intl.DateTimeFormat('en-KE', { dateStyle: 'medium', timeZone: TZ }).format(new Date(iso)) : '—';
