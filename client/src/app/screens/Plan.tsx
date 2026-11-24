import { Link, useSearchParams } from 'react-router-dom';
import { Area, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { SurvivalPlan } from '@shared/planning';
import type { PlanResponse } from '@shared/schemas';
import { api } from '../../lib/api';
import { currentMonth, kesCompact, monthLabel } from '../../lib/format';
import { useAsync } from '../../lib/useAsync';
import { BudgetVsActualChart } from '../../features/plan/BudgetVsActualChart';
import { PlanEditor } from '../../features/plan/PlanEditor';
import { SpendingRunwayChart } from '../../features/plan/SpendingRunwayChart';
import { addDaysIso, ksh, pf, shortDay, whole } from '../data';
import { Bar, Empty, Label, Loading, Notice, Panel, Row, Screen, Segmented } from '../ui';

type Tab = 'weekly' | 'categories' | 'runway' | 'month';

/** WF-06: the survival plan (weekly envelopes, categories, runway) plus the monthly category limits. */
export default function PlanScreen() {
  const [params, setParams] = useSearchParams();
  const tab = (['weekly', 'categories', 'runway', 'month'].includes(params.get('tab') ?? '') ? params.get('tab') : 'weekly') as Tab;
  const plan = useAsync(() => pf.currentPlan(), []);
  const p = plan.data;
  return (
    <Screen title="My survival plan">
      <Segmented label="Plan views" value={tab} onChange={(t) => setParams({ tab: t }, { replace: true })} options={[
        { value: 'weekly', label: 'Weekly' }, { value: 'categories', label: 'Categories' }, { value: 'runway', label: 'Runway' }, { value: 'month', label: 'Month' },
      ]} />
      <Notice>{plan.error?.message}</Notice>
      {tab === 'month' ? <Month /> : plan.loading && !p ? <Loading /> : !p?.status_ ? (
        <Empty title="No survival plan yet" body="Record the money you received and the essentials you must pay, and PesaFlex shares the rest over the days it must last.">
          <Link to="/plan/new" className="btn-primary mt-4">Record funding</Link>
        </Empty>
      ) : (
        <>
          {tab === 'weekly' && <Weekly plan={p} />}
          {tab === 'categories' && <Categories plan={p} />}
          {tab === 'runway' && <Runway plan={p} />}
        </>
      )}
    </Screen>
  );
}

function Weekly({ plan }: { plan: SurvivalPlan }) {
  const st = plan.status_!;
  const started = st.envelopes.filter((e) => e.startDate <= st.today);
  const overWeeks = started.filter((e) => e.spentCents > e.allocatedCents);
  const overBy = overWeeks.reduce((s, e) => s + e.spentCents - e.allocatedCents, 0);
  return (
    <>
      <ul>
        {st.envelopes.map((e) => {
          const over = e.spentCents > e.allocatedCents;
          const current = e.weekNo === st.currentWeek;
          return (
            <li key={e.weekNo} className="mb-3">
              <div className="mb-1.5 flex justify-between gap-2 text-[17px]">
                <span className={current ? 'font-bold text-heading' : ''}>Week {e.weekNo}{current ? ' · this week' : ''}</span>
                <span className={`num ${over ? 'font-semibold text-overspend' : ''}`}>{whole(e.spentCents)} / {whole(e.allocatedCents)}</span>
              </div>
              <Bar percent={over ? 100 : e.allocatedCents > 0 ? (e.spentCents / e.allocatedCents) * 100 : 0} tone={over ? 'bad' : 'good'}
                label={`Week ${e.weekNo}: ${whole(e.spentCents)} of ${whole(e.allocatedCents)} spent`} />
            </li>
          );
        })}
      </ul>
      {overWeeks.length > 0 ? (
        <Panel variant="warn" className="mt-2">
          ⚠ {weekList(overWeeks.map((e) => e.weekNo))} went {ksh(overBy)} over plan. The daily limit for the remaining {st.daysLeft} days is now {ksh(st.safeToSpendCents)} (was {whole(plan.dailyLimitCents)}).
        </Panel>
      ) : st.runsOutEarly ? (
        <Panel variant="warn" className="mt-2">⚠ At this pace your money runs out before {shortDay(plan.endDate)}. Keep to today&apos;s limit to make it last.</Panel>
      ) : null}
      <Projection plan={plan} />
    </>
  );
}

function Categories({ plan }: { plan: SurvivalPlan }) {
  const rows = plan.status_!.byCategory;
  const total = rows.reduce((s, r) => s + r.spentCents, 0);
  if (!rows.length) return <Empty title="No spending yet" body="Your spending by category in this plan will appear here." />;
  return (
    <>
      <ul>
        {rows.map((r) => (
          <li key={r.categoryId ?? 'none'} className="mb-3">
            <div className="mb-1.5 flex justify-between gap-2 text-[17px]">
              <span>{r.name}</span>
              <span className="num">{whole(r.spentCents)} · {Math.round((r.spentCents / total) * 100)}%</span>
            </div>
            <Bar percent={(r.spentCents / total) * 100} label={`${r.name}: ${Math.round((r.spentCents / total) * 100)}% of spending`} />
          </li>
        ))}
      </ul>
      <Panel className="mt-2">
        <Row left="Total spent" right={ksh(total)} strong last />
        <p className="mt-1 text-sm text-ink-soft">Since {shortDay(plan.startDate)}. Spending in a category you protected (rent, food basics, loan repayments) comes from that protected money first, so it does not lower your daily limit.</p>
      </Panel>
    </>
  );
}

function Runway({ plan }: { plan: SurvivalPlan }) {
  const st = plan.status_!;
  const total = plan.planningDays;
  const lasts = st.runwayDays === null ? total : Math.min(total, st.dayNo - 1 + st.runwayDays);
  const perDay = st.daysLeft > 0 ? st.remainingFlexibleCents / st.daysLeft : 0;
  return (
    <>
      <Panel>
        <Label>Runway</Label>
        <p className="font-display text-xl font-bold text-heading">Money lasts {lasts} of {total} days</p>
        <Bar className="my-3" percent={(lasts / total) * 100} tone={st.runsOutEarly ? 'bad' : 'good'} label="Runway" />
        <p className="text-ink-soft">Day {st.dayNo} of {total} · next money {shortDay(plan.endDate)}</p>
      </Panel>
      <Panel>
        <Row left="Average spend (last 7 days)" right={ksh(st.avgDailyCents)} />
        <Row left="Safe to spend today" right={ksh(st.safeToSpendCents)} />
        <Row left="Flexible money left" right={ksh(st.remainingFlexibleCents)} />
        <Row left="Days left" right={String(st.daysLeft)} last />
      </Panel>
      <Panel variant={st.runsOutEarly ? 'warn' : 'highlight'}>
        To make it to {shortDay(plan.endDate)}, keep to about {ksh(Math.max(0, perDay))} a day.
        {st.runsOutEarly ? ' At your current pace the money runs out early.' : ' You are on course.'}
      </Panel>
      <Projection plan={plan} />
    </>
  );
}

/** Money left over the plan: actual so far, then projected at the recent pace, against the protected buffer. */
function Projection({ plan }: { plan: SurvivalPlan }) {
  const st = plan.status_!;
  const buffer = plan.totals.bufferCents;
  const start = plan.totals.flexibleCents + buffer;
  const pace = st.avgDailyCents || st.safeToSpendCents;
  // cumulative spending per day from the envelopes is not stored per day, so rebuild it from the weeks
  const points: { day: number; date: string; actual: number | null; projected: number | null }[] = [];
  let spent = 0;
  for (let d = 1; d <= plan.planningDays; d++) {
    const date = addDaysIso(plan.startDate, d - 1);
    if (d < st.dayNo) {
      const env = st.envelopes.find((e) => date >= e.startDate && date <= e.endDate);
      if (env && date === env.endDate) spent += env.spentCents;
      points.push({ day: d, date, actual: env && date === env.endDate ? start - spent : null, projected: null });
    } else if (d === st.dayNo) {
      points.push({ day: d, date, actual: start - st.spentTotalCents, projected: start - st.spentTotalCents });
    } else {
      points.push({ day: d, date, actual: null, projected: Math.max(0, start - st.spentTotalCents - pace * (d - st.dayNo)) });
    }
  }
  points[0] = { ...points[0]!, actual: points[0]!.actual ?? start };
  return (
    <Panel className="mt-3">
      <Label>Projected balance</Label>
      <div className="h-52 w-full" role="img" aria-label={`Flexible money and buffer: ${ksh(start - st.spentTotalCents)} now. At your recent pace it reaches ${ksh(points.at(-1)!.projected ?? 0)} on ${shortDay(plan.endDate)}.`}>
        <ResponsiveContainer>
          <ComposedChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid stroke="rgb(var(--line))" vertical={false} />
            <XAxis dataKey="day" tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={28}
              tick={{ fontSize: 11, fill: 'rgb(var(--ink-faint))', fontFamily: 'DM Mono' }} tickFormatter={(d: number) => shortDay(addDaysIso(plan.startDate, d - 1))} />
            <YAxis width={58} tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: 'rgb(var(--ink-faint))', fontFamily: 'DM Mono' }} tickFormatter={(v: number) => kesCompact(v)} />
            <ReferenceLine y={buffer} stroke="rgb(var(--ink-faint))" strokeDasharray="5 5" />
            <ReferenceLine x={st.dayNo} stroke="#E3A82B" strokeWidth={1.5} />
            <Area dataKey="actual" connectNulls stroke="rgb(var(--heading))" strokeWidth={2.5} fill="rgb(var(--leaf) / 0.12)" dot={false} isAnimationActive={false} />
            <Line dataKey="projected" stroke={st.runsOutEarly ? 'rgb(var(--overspend))' : 'rgb(var(--leaf))'} strokeWidth={2} strokeDasharray="6 5" dot={false} isAnimationActive={false} />
            <Tooltip formatter={(v: number, k: string) => [ksh(v), k === 'actual' ? 'Left' : 'Projected']} labelFormatter={(d: number) => shortDay(addDaysIso(plan.startDate, d - 1))}
              contentStyle={{ borderRadius: 12, fontSize: 12, background: 'rgb(var(--surface))', borderColor: 'rgb(var(--line))' }} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <p className="mt-1 text-sm text-ink-soft">Dashed line = protected buffer ({ksh(buffer)}). Gold line = today.</p>
    </Panel>
  );
}

/** PesaFlex's monthly category limits, kept alongside the survival plan. */
function Month() {
  const month = currentMonth();
  const data = useAsync(() => api.get<PlanResponse>(`/api/student/plan/${month}`), [month]);
  if (data.loading && !data.data) return <Loading />;
  if (!data.data) return <Notice>{data.error?.message}</Notice>;
  return (
    <>
      <p className="mb-3 text-sm text-ink-soft">Optional limits per category for {monthLabel(month)}, on top of your survival plan.</p>
      <Panel><Label>Will your money last the month?</Label><SpendingRunwayChart plan={data.data} /></Panel>
      <Panel><Label>Budgeted vs spent</Label><BudgetVsActualChart categories={data.data.categories} /></Panel>
      <Panel><Label>Category limits</Label><PlanEditor month={month} categories={data.data.categories} onSaved={data.reload} /></Panel>
    </>
  );
}

// [1, 2] -> "Weeks 1–2"; [1, 3] -> "Weeks 1 and 3"; [2] -> "Week 2"
function weekList(n: number[]) {
  if (n.length === 1) return `Week ${n[0]}`;
  if (n.every((x, i) => i === 0 || x === n[i - 1]! + 1)) return `Weeks ${n[0]}–${n.at(-1)}`;
  return `Weeks ${n.slice(0, -1).join(', ')} and ${n.at(-1)}`;
}
