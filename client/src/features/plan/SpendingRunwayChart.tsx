import { Area, Bar, CartesianGrid, ComposedChart, Line, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { PlanResponse } from '@shared/schemas';
import { kes, kesCompact, monthLabel } from '../../lib/format';
import { buildRunway, type RunwayPoint } from './runway';

const C = { forest: '#0F3D2E', leaf: '#1F7A55', mint: '#D6EBDF', coin: '#E3A82B', red: '#C2412D', faint: '#8A9890', line: '#DCE4DE' };

/**
 * The runway: cumulative spending this month against the budget line, an even-pace guide,
 * and a projection from today's average. Where the projection crosses the budget, the chart
 * marks the day the money runs out.
 */
export function SpendingRunwayChart({ plan }: { plan: PlanResponse }) {
  const r = buildRunway(plan);
  const [, m] = plan.month.split('-');
  const short = monthLabel(plan.month, 'short').split(' ')[0];
  const early = r.runOutDay ? plan.daysInMonth - r.runOutDay + 1 : 0;

  return (
    <div>
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <div className={`rounded-2xl px-4 py-3 ${r.runOutDay ? 'bg-overspend-soft' : 'bg-mint'}`}>
          <p className="eyebrow">{r.runOutDay ? 'Money runs out' : 'Budget lasts'}</p>
          <p className={`font-display text-2xl font-extrabold ${r.runOutDay ? 'text-overspend' : 'text-forest'}`}>
            {r.runOutDay ? `${r.runOutDay} ${short}` : `to ${plan.daysInMonth} ${short}`}
          </p>
          <p className="text-xs text-ink-soft">
            {r.limit === 0 ? 'Set a budget below to see your runway.'
              : r.runOutDay ? `${early} day${early === 1 ? '' : 's'} before month end at your current pace.`
              : 'At your current pace, with room to spare.'}
          </p>
        </div>
        <div className="rounded-2xl border border-line px-4 py-3">
          <p className="eyebrow">Your average</p>
          <p className="num text-xl">{kes(r.avgPerDay)}<span className="text-sm text-ink-faint"> / day</span></p>
        </div>
        <div className="rounded-2xl border border-line px-4 py-3">
          <p className="eyebrow">Safe to spend</p>
          <p className="num text-xl text-leaf">{kes(r.safeDaily)}<span className="text-sm text-ink-faint"> / day</span></p>
          <p className="text-xs text-ink-soft">{r.daysLeft} day{r.daysLeft === 1 ? '' : 's'} left in {monthLabel(plan.month, 'long').split(' ')[0]}</p>
        </div>
      </div>

      <div className="h-72 w-full sm:h-80" role="img" aria-label={`Spending so far ${kes(r.spent)} of a ${kes(r.limit)} budget.${r.runOutDay ? ` Projected to run out on day ${r.runOutDay}.` : ''}`}>
        <ResponsiveContainer>
          <ComposedChart data={r.points} margin={{ top: 16, right: 8, bottom: 0, left: 0 }}>
            <defs>
              <linearGradient id="spent" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={C.forest} stopOpacity={0.28} />
                <stop offset="100%" stopColor={C.forest} stopOpacity={0.02} />
              </linearGradient>
            </defs>
            <CartesianGrid stroke={C.line} vertical={false} />
            <XAxis dataKey="day" tickLine={false} axisLine={{ stroke: C.line }} interval="preserveStartEnd" minTickGap={18}
              tick={{ fontSize: 11, fill: C.faint, fontFamily: 'DM Mono' }} tickFormatter={(d: number) => `${d}/${Number(m)}`} />
            <YAxis yAxisId="cum" tickLine={false} axisLine={false} width={70}
              tick={{ fontSize: 11, fill: C.faint, fontFamily: 'DM Mono' }} tickFormatter={(v: number) => kesCompact(v)} />
            <YAxis yAxisId="day" orientation="right" hide domain={[0, (max: number) => max * 4]} />
            {r.runOutDay && (
              <ReferenceArea yAxisId="cum" x1={r.runOutDay} x2={plan.daysInMonth} fill={C.red} fillOpacity={0.06} ifOverflow="extendDomain" />
            )}
            <Bar yAxisId="day" dataKey="spentToday" fill={C.mint} radius={[3, 3, 0, 0]} maxBarSize={10} isAnimationActive={false} />
            {r.limit > 0 && (
              <ReferenceLine yAxisId="cum" y={r.limit} stroke={C.forest} strokeWidth={1.5}
                label={{ value: `Budget ${kesCompact(r.limit)}`, position: 'insideTopLeft', fill: C.forest, fontSize: 11, fontFamily: 'DM Mono' }} />
            )}
            <Line yAxisId="cum" dataKey="pace" stroke={C.leaf} strokeWidth={1.5} strokeDasharray="2 4" dot={false} isAnimationActive={false} />
            <Area yAxisId="cum" dataKey="actual" stroke={C.forest} strokeWidth={2.5} fill="url(#spent)" connectNulls={false} dot={false} />
            <Line yAxisId="cum" dataKey="projected" stroke={r.runOutDay ? C.red : C.leaf} strokeWidth={2} strokeDasharray="6 5" dot={false} isAnimationActive={false} />
            {r.runOutDay && (
              <ReferenceLine yAxisId="cum" x={r.runOutDay} stroke={C.coin} strokeWidth={2}
                label={{ value: `Runs out ${r.runOutDay}/${Number(m)}`, position: 'top', fill: C.red, fontSize: 11, fontWeight: 600 }} />
            )}
            <Tooltip content={<RunwayTip />} cursor={{ stroke: C.faint, strokeDasharray: '3 3' }} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-ink-soft">
        <li className="flex items-center gap-2"><span className="h-0.5 w-5 bg-forest" />Spent so far</li>
        <li className="flex items-center gap-2"><span className="w-5 border-t-2 border-dashed border-overspend" />Projection at your pace</li>
        <li className="flex items-center gap-2"><span className="w-5 border-t-2 border-dotted border-leaf" />Even pace</li>
        <li className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-sm bg-leaf-100" />Spent each day</li>
      </ul>
    </div>
  );
}

function RunwayTip({ active, payload }: { active?: boolean; payload?: { payload: RunwayPoint }[] }) {
  const p = active ? payload?.[0]?.payload : undefined;
  if (!p) return null;
  return (
    <div className="rounded-xl border border-line bg-white px-3 py-2 text-xs shadow-card">
      <p className="font-semibold text-forest">Day {p.day}</p>
      {p.actual !== null && <p>Spent to date: <span className="num">{kes(p.actual)}</span></p>}
      {p.actual === null && p.projected !== null && <p>Projected: <span className="num">{kes(p.projected)}</span></p>}
      <p className="text-ink-soft">That day: <span className="num">{kes(p.spentToday)}</span></p>
      <p className="text-ink-soft">Even pace: <span className="num">{kes(p.pace)}</span></p>
    </div>
  );
}
