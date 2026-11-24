/**
 * The survival engine, ported from the SFSP backend. Pure functions only: no database,
 * no clock. Amounts are whole cents, days are 'YYYY-MM-DD' Nairobi calendar dates.
 *
 *   X = F - E - B - G
 *   F = money available, E = protected essentials,
 *   B = emergency buffer = bufferPercent of (F - E),
 *   G = savings-goal contributions, X = flexible money
 *   daily limit = X / D (rounded down), D = days the money must last
 *   weekly envelope = daily limit x days in that week (the last week takes the rounding)
 */
import type { Envelope, Level, PlanPreview } from '../../../shared/planning.js';
import { badRequest } from './http.js';

const DAY = 86_400_000;
const toMs = (d: string) => Date.parse(`${d}T00:00:00Z`);
export const addDays = (d: string, n: number) => new Date(toMs(d) + n * DAY).toISOString().slice(0, 10);
/** Days from a to b, counting both ends. */
export const spanDays = (a: string, b: string) => Math.round((toMs(b) - toMs(a)) / DAY) + 1;

export interface BuildInput {
  fundingCents: number; essentialsCents: number; goalsCents: number; bufferPercent: number; startDate: string; endDate: string;
}

export function buildPlan(i: BuildInput): Omit<PlanPreview, 'bufferPercent'> {
  if (i.essentialsCents > i.fundingCents) {
    throw badRequest('Your essentials cost more than the money you have. Reduce or remove some essentials.');
  }
  const afterEssentials = i.fundingCents - i.essentialsCents;
  const bufferCents = Math.round((afterEssentials * i.bufferPercent) / 100);
  const maxGoals = afterEssentials - bufferCents;
  if (i.goalsCents > maxGoals) {
    throw badRequest(`Savings contributions are too high. The most you can set aside is KSh ${(maxGoals / 100).toLocaleString('en-KE')}.`);
  }
  const flexibleCents = afterEssentials - bufferCents - i.goalsCents;
  const planningDays = spanDays(i.startDate, i.endDate);
  if (planningDays < 1) throw badRequest('The plan must cover at least one day');
  const dailyLimitCents = Math.floor(flexibleCents / planningDays);
  return {
    startDate: i.startDate,
    endDate: i.endDate,
    planningDays,
    totals: { fundingCents: i.fundingCents, essentialsCents: i.essentialsCents, bufferCents, goalsCents: i.goalsCents, flexibleCents },
    dailyLimitCents,
    envelopes: envelopes(i.startDate, i.endDate, flexibleCents, dailyLimitCents),
  };
}

/** Weekly envelopes; the last (possibly short) week also gets the cents lost to rounding, so they add up to X. */
export function envelopes(startDate: string, endDate: string, flexibleCents: number, dailyLimitCents: number): Envelope[] {
  const out: Envelope[] = [];
  let allocatedSoFar = 0;
  for (let weekNo = 1, start = startDate; start <= endDate; weekNo += 1, start = addDays(start, 7)) {
    const end = addDays(start, 6) > endDate ? endDate : addDays(start, 6);
    const days = spanDays(start, end);
    const isLast = end === endDate;
    const allocatedCents = isLast ? flexibleCents - allocatedSoFar : dailyLimitCents * days;
    allocatedSoFar += allocatedCents;
    out.push({ weekNo, startDate: start, endDate: end, days, allocatedCents });
  }
  return out;
}

export interface Thresholds { overspendWarningPercent: number; criticalRunwayDays: number }
export interface StatusInput {
  startDate: string; endDate: string; flexibleCents: number; dailyLimitCents: number;
  expenses: { day: string; amountCents: number }[];
  today: string;
  thresholds: Thresholds;
}

/** Where the student stands today: today's safe-to-spend, envelopes, runway and warning level. */
export function planStatus(p: StatusInput) {
  const day = p.today < p.startDate ? p.startDate : p.today; // before the plan starts, act as day 1
  const ended = day > p.endDate;
  const planningDays = spanDays(p.startDate, p.endDate);
  const daysLeft = ended ? 0 : spanDays(day, p.endDate);

  let spentTotal = 0;
  let spentToday = 0;
  for (const e of p.expenses) {
    spentTotal += e.amountCents;
    if (e.day === day) spentToday += e.amountCents;
  }
  const spentBeforeToday = spentTotal - spentToday;
  const remainingCents = p.flexibleCents - spentTotal;

  // Today's safe-to-spend: what was left this morning, shared over the days left.
  const todayLimitCents = daysLeft > 0 ? Math.max(0, Math.floor((p.flexibleCents - spentBeforeToday) / daysLeft)) : 0;
  const leftTodayCents = todayLimitCents - spentToday;

  const env = envelopes(p.startDate, p.endDate, p.flexibleCents, p.dailyLimitCents).map((e) => {
    const spentCents = p.expenses.filter((x) => x.day >= e.startDate && x.day <= e.endDate).reduce((a, x) => a + x.amountCents, 0);
    return { ...e, spentCents, remainingCents: e.allocatedCents - spentCents };
  });
  const currentWeek = env.find((e) => day >= e.startDate && day <= e.endDate) ?? null;
  const weekPercentUsed = currentWeek && currentWeek.allocatedCents > 0 ? Math.round((currentWeek.spentCents / currentWeek.allocatedCents) * 100) : 0;

  // Runway: at the recent pace (last 7 days, or fewer early in the plan), how long will the money last?
  const daysElapsed = Math.min(spanDays(p.startDate, day), planningDays);
  const windowDays = Math.max(1, Math.min(7, daysElapsed));
  const windowStart = addDays(day, -(windowDays - 1));
  const spentInWindow = p.expenses.filter((e) => e.day >= windowStart && e.day <= day).reduce((a, e) => a + e.amountCents, 0);
  const avgDaily = spentInWindow / windowDays;

  let runwayDays: number | null;
  if (remainingCents <= 0) runwayDays = 0;
  else if (avgDaily === 0) runwayDays = null;
  else runwayDays = Math.floor(remainingCents / avgDaily);
  const runsOutEarly = runwayDays !== null && runwayDays < daysLeft;

  let level: Level = 'ON_TRACK';
  if (!ended && (spentToday > todayLimitCents || runsOutEarly)) level = 'WARNING';
  if (currentWeek && weekPercentUsed >= p.thresholds.overspendWarningPercent) level = 'WARNING';
  if (currentWeek && currentWeek.spentCents > currentWeek.allocatedCents) level = 'OVER';
  if (!ended && (remainingCents <= 0 || (runsOutEarly && (runwayDays ?? 0) < p.thresholds.criticalRunwayDays))) level = 'CRITICAL';

  return {
    today: day,
    dayNo: Math.min(planningDays, spanDays(p.startDate, day)),
    ended,
    daysLeft,
    safeToSpendCents: todayLimitCents,
    spentTodayCents: spentToday,
    leftTodayCents,
    spentTotalCents: spentTotal,
    remainingFlexibleCents: remainingCents,
    avgDailyCents: Math.round(avgDaily),
    runwayDays,
    runsOutEarly,
    level,
    currentWeek: currentWeek?.weekNo ?? null,
    weekPercentUsed,
    envelopes: env,
  };
}
