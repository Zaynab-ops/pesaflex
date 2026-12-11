import { lazy, Suspense, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { ExpenseRow, SurvivalPlan } from '@shared/planning';
import { isNetworkError, readSnapshot, saveSnapshot } from '../../lib/offline';
import { useAsync } from '../../lib/useAsync';
import { addDaysIso, ksh, pf, shortDay, todayIso, whole } from '../data';
import { useUnreadAlerts } from '../Shell';
import { BarButton, Label, Loading, Notice, Panel, Screen } from '../ui';

// the chart library loads only on this screen and the Plan screen
const HomeChart = lazy(() => import('../HomeChart'));
const WeeksChart = lazy(() => import('../WeeksChart'));

/** What the dashboard shows; also kept on the phone so it can be shown offline. */
interface DashData { plan: SurvivalPlan | null; week: ExpenseRow[] }

/** The student dashboard: the plan's figures, weeks 1 to 4, the last seven days and where the money went. */
export default function Dashboard() {
  const nav = useNavigate();
  const { unread } = useUnreadAlerts();
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const data = useAsync(async (): Promise<DashData> => {
    try {
      const [plan, week] = await Promise.all([pf.currentPlan(), pf.entries(1, 100, addDaysIso(todayIso(), -6)).catch(() => ({ items: [] as ExpenseRow[] }))]);
      const d = { plan, week: week.items };
      saveSnapshot('dashboard', d); setSavedAt(null);
      return d;
    } catch (e) {
      const snap = isNetworkError(e) ? readSnapshot<DashData>('dashboard') : null;
      if (!snap) throw e;
      setSavedAt(snap.at);
      return snap.data;
    }
  }, []);
  const plan = data.data?.plan;
  const st = plan?.status_;

  return (
    <Screen title="Dashboard" right={<>
      <BarButton icon="bell" label="Alerts" badge={unread} onClick={() => nav('/alerts')} />
      <BarButton icon="user" label="Profile" onClick={() => nav('/profile')} />
    </>}>
      <Notice>{data.error && isNetworkError(data.error) ? 'You are offline and this phone has no saved figures yet.' : data.error?.message}</Notice>
      {savedAt && <p className="mb-3 text-sm text-ink-soft">Offline · figures from {new Date(savedAt).toLocaleString('en-KE', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}</p>}
      {data.loading && !data.data ? <Loading /> : plan && st ? (
        <>
          <p className="mb-3 text-sm text-ink-soft">Day {st.dayNo} of {plan.planningDays} · {shortDay(plan.startDate)} to {shortDay(plan.endDate)}</p>
          <Figures plan={plan} />
          <WeeksOneToFour plan={plan} />
          <LastSevenDays entries={data.data!.week} limitCents={st.safeToSpendCents}
            protectedIds={new Set(plan.essentials.map((e) => e.categoryId).filter((id): id is string => !!id))} />
          <Categories items={st.byCategory} />
        </>
      ) : (
        <Panel variant="highlight">
          <Label>Your dashboard</Label>
          <p className="text-[17px] leading-relaxed">Your charts appear here once you have a survival plan. Record the money you received to create one.</p>
          <Link to="/plan/new" className="btn-primary mt-4 w-full !min-h-[48px] text-base">Record funding</Link>
        </Panel>
      )}
    </Screen>
  );
}

/** The four headline figures of the plan. */
function Figures({ plan }: { plan: SurvivalPlan }) {
  const st = plan.status_!;
  const paid = plan.essentials.filter((e) => e.isPaid).reduce((s, e) => s + e.amountCents, 0);
  const balance = plan.totals.fundingCents - st.spentTotalCents - paid;
  return (
    <div className="mb-3 grid grid-cols-2 gap-3">
      <Stat label="Balance" value={ksh(balance)} note="money not yet spent" />
      <Stat label="Flexible left" value={ksh(st.remainingFlexibleCents)} note={`for ${st.daysLeft} day${st.daysLeft === 1 ? '' : 's'}`} />
      <Stat label="Daily average" value={ksh(st.avgDailyCents)} note={`limit ${whole(plan.dailyLimitCents)}`} bad={st.avgDailyCents > plan.dailyLimitCents} />
      <Stat label="Flexible spent" value={ksh(st.spentTotalCents)} note={`in ${st.dayNo} day${st.dayNo === 1 ? '' : 's'}, essentials apart`} />
    </div>
  );
}

/** Week 1 to week 4 of the plan: each week's budget (its envelope) against what was spent. */
function WeeksOneToFour({ plan }: { plan: SurvivalPlan }) {
  const st = plan.status_!;
  const weeks = st.envelopes.filter((e) => e.weekNo >= 1 && e.weekNo <= 4);
  if (!weeks.length) return null;
  const now = st.currentWeek ?? weeks.length;
  const points = weeks.map((e) => ({
    week: `Week ${e.weekNo}`, budget: e.allocatedCents, spent: e.weekNo > now ? 0 : e.spentCents,
    state: e.weekNo < now ? 'done' as const : e.weekNo === now ? 'current' as const : 'upcoming' as const,
  }));
  const budget = points.reduce((s, p) => s + p.budget, 0);
  const spent = points.reduce((s, p) => s + p.spent, 0);
  const summary = `Weeks 1 to 4: ${points.map((p) => `${p.week} spent KSh ${whole(p.spent)} of a KSh ${whole(p.budget)} budget`).join('; ')}.`;
  return (
    <Panel>
      <Label right={<span className="text-xs text-ink-soft">week {now} now</span>}>Week 1 to week 4</Label>
      <div role="img" aria-label={summary} className="h-[210px]">
        <Suspense fallback={<div className="h-full animate-pulse rounded-xl bg-line/40" />}>
          <WeeksChart points={points} />
        </Suspense>
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-soft" aria-hidden="true">
        <li className="flex items-center gap-1.5"><span className="h-[3px] w-5 rounded bg-leaf" />Spent each week</li>
        <li className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-overspend" />Over budget</li>
        <li className="flex items-center gap-1.5"><span className="w-5 border-t-2 border-dashed border-coin" />Weekly budget</li>
      </ul>
      <table className="mt-3 w-full text-left text-[14px]">
        <thead><tr className="text-xs uppercase tracking-wide text-ink-soft">
          <th className="py-1.5 font-semibold">Week</th><th className="py-1.5 text-right font-semibold">Budget</th>
          <th className="py-1.5 text-right font-semibold">Spent</th><th className="py-1.5 text-right font-semibold">Left</th>
        </tr></thead>
        <tbody>
          {weeks.map((e, i) => {
            const p = points[i]!;
            const left = p.budget - p.spent;
            return (
              <tr key={e.weekNo} className="border-t border-line">
                <td className="py-2">
                  <span className="font-semibold text-heading">Week {e.weekNo}</span>
                  <span className="block text-xs text-ink-soft">{shortDay(e.startDate)} to {shortDay(e.endDate)}{p.state === 'current' ? ' · now' : p.state === 'upcoming' ? ' · coming' : ''}</span>
                </td>
                <td className="num py-2 text-right">{whole(p.budget)}</td>
                <td className="num py-2 text-right">{p.state === 'upcoming' ? '–' : whole(p.spent)}</td>
                <td className={`num py-2 text-right font-semibold ${left < 0 ? 'text-overspend' : 'text-leaf'}`}>{p.state === 'upcoming' ? '–' : left < 0 ? `−${whole(-left)}` : whole(left)}</td>
              </tr>
            );
          })}
        </tbody>
        <tfoot><tr className="border-t-2 border-line">
          <td className="py-2 font-semibold text-heading">Total</td><td className="num py-2 text-right font-semibold">{whole(budget)}</td>
          <td className="num py-2 text-right font-semibold">{whole(spent)}</td><td />
        </tr></tfoot>
      </table>
    </Panel>
  );
}

function Stat({ label, value, note, bad }: { label: string; value: string; note: string; bad?: boolean }) {
  return (
    <Panel className="!mb-0">
      <Label>{label}</Label>
      <p className={`num text-lg font-semibold ${bad ? 'text-overspend' : 'text-heading'}`}>{value}</p>
      <p className="text-xs text-ink-soft">{note}</p>
    </Panel>
  );
}

const nairobiDay = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Nairobi' }).format(new Date(iso));
const weekday = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' });

/** The last seven days in one chart: a line for each day's flexible spending against today's limit, and a line for the running total. */
function LastSevenDays({ entries, limitCents, protectedIds }: { entries: ExpenseRow[]; limitCents: number; protectedIds: Set<string> }) {
  const today = todayIso();
  const days = Array.from({ length: 7 }, (_, i) => addDaysIso(today, i - 6));
  // spending on protected essentials (rent, food basics…) comes from their own money, so only flexible spending is compared with the limit
  const spent = days.map((day) => entries.filter((e) => e.type === 'expense' && nairobiDay(e.occurredAt) === day && !(e.category && protectedIds.has(e.category.id)))
    .reduce((s, e) => s + e.amountCents, 0));
  let running = 0;
  const points = days.map((day, i) => ({ day: weekday(day), spent: spent[i] ?? 0, total: (running += spent[i] ?? 0), isToday: day === today }));
  const overDays = spent.filter((s) => s > limitCents).length;
  const weekTotal = running;
  const summary = `Spending over the last seven days: ${points.map((p) => `${p.day} KSh ${whole(p.spent)}`).join(', ')}. `
    + `Running total KSh ${whole(weekTotal)}. Today's limit KSh ${whole(limitCents)}; over it on ${overDays} day${overDays === 1 ? '' : 's'}.`;

  return (
    <Panel>
      <Label>Last 7 days</Label>
      <div role="img" aria-label={summary} className="h-[200px]">
        <Suspense fallback={<div className="h-full animate-pulse rounded-xl bg-line/40" />}>
          <HomeChart points={points} limitCents={limitCents} />
        </Suspense>
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-soft" aria-hidden="true">
        <li className="flex items-center gap-1.5"><span className="h-[3px] w-5 rounded bg-leaf" />Spent each day (left scale)</li>
        <li className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-overspend" />Over the limit</li>
        <li className="flex items-center gap-1.5"><span className="h-0.5 w-5 rounded bg-coin" />Running total (right scale)</li>
        <li className="flex items-center gap-1.5"><span className="w-5 border-t-2 border-dashed border-heading" />Today's limit</li>
      </ul>
      <p className="mt-2 text-sm text-ink-soft">
        {weekTotal === 0 ? 'No spending recorded in the last seven days.'
          : `KSh ${whole(weekTotal)} spent in the last 7 days · over today's limit on ${overDays} day${overDays === 1 ? '' : 's'}`}
      </p>
    </Panel>
  );
}

/** Slice colours for the category chart: each a different lightness, so slices can be told apart without colour vision. */
const SLICES = [
  { stroke: 'stroke-heading', dot: 'bg-heading' },
  { stroke: 'stroke-leaf', dot: 'bg-leaf' },
  { stroke: 'stroke-coin', dot: 'bg-coin' },
  { stroke: 'stroke-slate', dot: 'bg-slate' },
  { stroke: 'stroke-line', dot: 'bg-line' },
];

/** Where the money went in this plan: a donut chart with its legend, largest category first. */
function Categories({ items }: { items: { categoryId: string | null; name: string; spentCents: number }[] }) {
  const sorted = [...items].filter((c) => c.spentCents > 0).sort((a, b) => b.spentCents - a.spentCents);
  if (!sorted.length) return null;
  const top = sorted.slice(0, 4);
  const others = sorted.slice(4).reduce((s, c) => s + c.spentCents, 0);
  const rows = others > 0 ? [...top, { categoryId: 'others', name: 'Other', spentCents: others }] : top;
  const totalSpent = sorted.reduce((s, c) => s + c.spentCents, 0);
  const pct = (c: number) => (c / totalSpent) * 100;
  const summary = `Spending by category: ${rows.map((c) => `${c.name} KSh ${whole(c.spentCents)} (${Math.round(pct(c.spentCents))}%)`).join(', ')}.`;
  let start = 0;

  return (
    <Panel>
      <Label right={<Link to="/plan" className="text-sm text-ink underline underline-offset-4">Plan</Link>}>Where your money went</Label>
      <div className="flex items-center gap-5">
        <div className="relative h-32 w-32 shrink-0">
          <svg viewBox="0 0 42 42" className="h-full w-full -rotate-90" role="img" aria-label={summary}>
            <circle cx="21" cy="21" r="15.9155" fill="none" strokeWidth="6" className="stroke-sunken" />
            {rows.map((c, i) => {
              const share = pct(c.spentCents);
              const el = (
                <circle key={c.categoryId ?? c.name} cx="21" cy="21" r="15.9155" fill="none" strokeWidth="6"
                  strokeDasharray={`${Math.max(share - 0.6, 0.4)} ${100 - Math.max(share - 0.6, 0.4)}`} strokeDashoffset={-start}
                  className={SLICES[i % SLICES.length]!.stroke} />
              );
              start += share;
              return el;
            })}
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center" aria-hidden="true">
            <span className="num text-sm font-semibold text-heading">{whole(totalSpent)}</span>
            <span className="text-[11px] text-ink-soft">spent</span>
          </div>
        </div>
        <ul className="min-w-0 flex-1 space-y-1.5" aria-hidden="true">
          {rows.map((c, i) => (
            <li key={c.categoryId ?? c.name} className="flex items-center gap-2 text-[15px]">
              <span className={`h-3 w-3 shrink-0 rounded-sm ${SLICES[i % SLICES.length]!.dot}`} />
              <span className="min-w-0 flex-1 truncate text-ink">{c.name}</span>
              <span className="num shrink-0 text-heading">{Math.round(pct(c.spentCents))}%</span>
            </li>
          ))}
        </ul>
      </div>
    </Panel>
  );
}

