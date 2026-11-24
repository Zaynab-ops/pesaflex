import { nairobiDate } from './time.js';

/** Resolves an optional from/to (Nairobi dates, inclusive) to concrete dates; default is the last 30 days. */
export function resolveRange(q: { from?: string; to?: string }, defaultDays = 30) {
  const today = nairobiDate();
  const to = q.to && q.to < today ? q.to : today; // nothing is recorded in the future
  const from = q.from ?? nairobiDate(new Date(new Date(`${to}T12:00:00+03:00`).getTime() - (defaultDays - 1) * 86_400_000));
  // cap at 3 years so a single request cannot scan the whole history unbounded
  const min = nairobiDate(new Date(new Date(`${to}T12:00:00+03:00`).getTime() - 3 * 366 * 86_400_000));
  return { from: from < min ? min : from, to };
}

export type Interval = 'day' | 'week' | 'month';
/** SQL: Nairobi calendar period (date) a timestamptz column falls in. $interval must be a bound parameter. */
export const periodOf = (col: string, intervalParam: string) =>
  `date_trunc(${intervalParam}, ${col} AT TIME ZONE 'Africa/Nairobi')::date`;
/** SQL: every period between two date parameters, so charts get explicit zeros. */
export const periodsBetween = (fromParam: string, toParam: string, intervalParam: string) =>
  `SELECT gs::date AS period FROM generate_series(date_trunc(${intervalParam}, ${fromParam}::date), date_trunc(${intervalParam}, ${toParam}::date), ('1 ' || ${intervalParam})::interval) gs`;
