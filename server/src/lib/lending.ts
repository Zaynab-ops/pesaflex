/**
 * The peer-to-peer lending rules (FR17, NFR11) and contribution cycles, as pure functions so
 * they can be unit-tested with worked numbers. Money is integer cents; M-Pesa moves whole
 * shillings, so every amount that becomes a payment is a multiple of 100.
 */
import { addDays, spanDays } from './survival.js';

export interface LendingRules {
  limitMultiplier: number; maxLoanCents: number; maxGroupExposurePercent: number;
  maxInstalments: number; maxRepayDays: number; affordabilityPercent: number;
}

/** Votes needed: a simple majority of all members, with the borrower's own request counting as one approval. */
export const votesNeeded = (memberCount: number) => Math.floor(memberCount / 2) + 1;

/** A member's limit: a multiple of what they have contributed, capped globally and by what the pool can spare. */
export function borrowLimit(i: {
  myContributionsCents: number; poolCents: number; outstandingCents: number; contributedTotalCents: number; rules: LendingRules;
}) {
  const byContributions = Math.floor((i.myContributionsCents * i.rules.limitMultiplier) / 100) * 100;
  // at most maxGroupExposurePercent of everything contributed may be out on loan at once
  const exposureRoom = Math.floor((i.contributedTotalCents * i.rules.maxGroupExposurePercent) / 100) - i.outstandingCents;
  const room = Math.min(byContributions, i.rules.maxLoanCents, i.poolCents, exposureRoom);
  return Math.max(0, Math.floor(room / 100) * 100);
}

/** Flat fee in whole shillings, rounded down: never compound interest (NFR11). */
export const loanFee = (principalCents: number, feePercent: number) => Math.floor((principalCents * feePercent) / 100 / 100) * 100;

/** Equal fortnightly instalments in whole shillings; the last one takes the remainder. */
export const INSTALMENT_GAP_DAYS = 14;
export function schedule(totalCents: number, instalments: number, firstDueDate: string) {
  const shillings = totalCents / 100;
  const each = Math.floor(shillings / instalments);
  return Array.from({ length: instalments }, (_, k) => ({
    seq: k + 1,
    dueDate: addDays(firstDueDate, k * INSTALMENT_GAP_DAYS),
    amountCents: (k === instalments - 1 ? shillings - each * (instalments - 1) : each) * 100,
  }));
}

/**
 * Affordability check (WF-11): repayments that fall inside the borrower's current plan are added
 * to their essentials, so they reduce the flexible money left. They may use at most
 * affordabilityPercent of it, and the new daily limit is shown before the request is sent.
 */
export function affordability(i: {
  plan: { today: string; endDate: string; remainingFlexibleCents: number; daysLeft: number } | null;
  schedule: { dueDate: string; amountCents: number }[];
  affordabilityPercent: number;
}) {
  if (!i.plan) {
    return { ok: false, reason: 'Create a survival plan first, so PesaFlex can check that you can afford the repayments.',
      dailyBeforeCents: null, dailyAfterCents: null, repaymentsInPlanCents: 0, remainingFlexibleCents: null };
  }
  const p = i.plan;
  const inPlan = i.schedule.filter((s) => s.dueDate <= p.endDate).reduce((s, x) => s + x.amountCents, 0);
  const days = Math.max(1, p.daysLeft);
  const before = Math.floor(Math.max(0, p.remainingFlexibleCents) / days);
  const after = Math.floor(Math.max(0, p.remainingFlexibleCents - inPlan) / days);
  const cap = Math.floor((Math.max(0, p.remainingFlexibleCents) * i.affordabilityPercent) / 100);
  const ok = inPlan <= cap;
  return {
    ok,
    reason: ok ? null : `These repayments would take ${pct(inPlan, p.remainingFlexibleCents)} of the flexible money left in your plan. The most allowed is ${i.affordabilityPercent}%. Borrow less, or spread it over more instalments.`,
    dailyBeforeCents: before, dailyAfterCents: after, repaymentsInPlanCents: inPlan, remainingFlexibleCents: p.remainingFlexibleCents,
  };
}
const pct = (a: number, b: number) => (b <= 0 ? 'all' : `${Math.round((a / b) * 100)}%`);

/** Every rule a request must pass, as plain-language problems (empty = allowed). */
export function checkRequest(i: {
  principalCents: number; limitCents: number; instalments: number; firstDueDate: string; today: string;
  lastDueDate: string; rules: LendingRules; affordable: boolean; hasOpenLoan: boolean; enabled: boolean;
}) {
  const problems: string[] = [];
  if (!i.enabled) problems.push('Peer loans are switched off at the moment.');
  if (i.hasOpenLoan) problems.push('You already have a loan in this group. Repay it before asking for another.');
  if (i.principalCents > i.limitCents) problems.push(`Your limit right now is KSh ${(i.limitCents / 100).toLocaleString('en-KE')}.`);
  if (i.instalments > i.rules.maxInstalments) problems.push(`Repay in at most ${i.rules.maxInstalments} instalments.`);
  if (i.firstDueDate <= i.today) problems.push('The first repayment must be after today.');
  if (spanDays(i.today, i.lastDueDate) - 1 > i.rules.maxRepayDays) problems.push(`The last repayment must be within ${i.rules.maxRepayDays} days.`);
  if (!i.affordable) problems.push('The repayments do not pass the affordability check.');
  return problems;
}

/** Contribution cycles start on the group's start date; cycle 1 is the first week or month. */
export function cycleOf(startsOn: string, frequency: 'weekly' | 'monthly', today: string) {
  if (today < startsOn) return { cycleNo: 0, start: startsOn, end: addDays(frequency === 'weekly' ? addDays(startsOn, 7) : addMonths(startsOn, 1), -1) };
  if (frequency === 'weekly') {
    const n = Math.floor((spanDays(startsOn, today) - 1) / 7);
    const start = addDays(startsOn, n * 7);
    return { cycleNo: n + 1, start, end: addDays(start, 6) };
  }
  let n = 0;
  while (addMonths(startsOn, n + 1) <= today) n++;
  const start = addMonths(startsOn, n);
  return { cycleNo: n + 1, start, end: addDays(addMonths(startsOn, n + 1), -1) };
}
/** Same day of month, clamped to the month's last day (31 Jan + 1 month = 28/29 Feb). */
export function addMonths(d: string, n: number) {
  const [y, m, day] = d.split('-').map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(day, last));
  return t.toISOString().slice(0, 10);
}

/** Merry-go-round: cycle k pays out to the member at position ((k - 1) mod n) + 1. */
export const payoutPositionFor = (cycleNo: number, memberCount: number) => ((Math.max(1, cycleNo) - 1) % memberCount) + 1;
