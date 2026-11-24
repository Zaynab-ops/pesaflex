import type { PlanResponse } from '@shared/schemas';

export interface RunwayPoint {
  day: number;
  spentToday: number;            // cents spent that day
  actual: number | null;         // cumulative cents up to today
  projected: number | null;      // cumulative cents projected from today to month end
  pace: number;                  // even-pace cumulative cents (budget spread evenly)
}
export interface Runway {
  points: RunwayPoint[];
  limit: number;
  spent: number;
  avgPerDay: number;
  /** Day the projected spend crosses the budget limit, or null if it lasts the month. */
  runOutDay: number | null;
  /** Even daily amount that would make the rest of the budget last to month end. */
  safeDaily: number;
  daysLeft: number;
}

/**
 * Projects the month from the student's average daily spending so far.
 * For a past month every day counts as elapsed; for a future month nothing does.
 */
export function buildRunway(plan: PlanResponse): Runway {
  const n = plan.daysInMonth;
  const limit = plan.overview.budgetLimitCents;
  const elapsed = plan.today ?? (plan.month < new Date().toISOString().slice(0, 7) ? n : 0);
  let cum = 0;
  const actualCum: number[] = [];
  for (const d of plan.daily) { cum += d.spentCents; actualCum.push(cum); }
  const spent = elapsed > 0 ? actualCum[elapsed - 1]! : 0;
  const avgPerDay = elapsed > 0 ? spent / elapsed : 0;

  let runOutDay: number | null = null;
  const points: RunwayPoint[] = plan.daily.map((d, i) => {
    const day = i + 1;
    const actual = day <= elapsed ? actualCum[i]! : null;
    const projected = day >= elapsed && elapsed > 0 ? spent + avgPerDay * (day - elapsed) : null;
    const value = actual ?? projected;
    if (runOutDay === null && limit > 0 && value !== null && value > limit) runOutDay = day;
    return { day, spentToday: d.spentCents, actual, projected, pace: limit > 0 ? (limit * day) / n : 0 };
  });
  const daysLeft = Math.max(n - elapsed, 0);
  const safeDaily = daysLeft > 0 ? Math.max(limit - spent, 0) / daysLeft : 0;
  return { points, limit, spent, avgPerDay, runOutDay, safeDaily, daysLeft };
}
