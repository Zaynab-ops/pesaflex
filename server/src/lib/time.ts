export const TZ = 'Africa/Nairobi';

/** Current month in Nairobi as 'YYYY-MM'. */
export function nairobiMonth(d = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit' }).format(d);
}
/** Day of the month in Nairobi. */
export function nairobiDay(d = new Date()): number {
  return Number(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, day: 'numeric' }).format(d));
}
export function daysInMonth(month: string): number {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}
/** Today's date in Nairobi as 'YYYY-MM-DD'. */
export function nairobiDate(d = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
/** SQL for the start of a Nairobi calendar date given as a 'YYYY-MM-DD' parameter. */
export const dayStart = (param: string) => `((${param})::date::timestamp AT TIME ZONE 'Africa/Nairobi')`;
/** SQL for the end (exclusive) of a Nairobi calendar date given as a parameter. */
export const dayEnd = (param: string) => `(((${param})::date + 1)::timestamp AT TIME ZONE 'Africa/Nairobi')`;
