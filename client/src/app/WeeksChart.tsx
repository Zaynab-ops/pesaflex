import { Bar, CartesianGrid, Cell, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { kes, kesCompact } from '../lib/format';

const C = { leaf: '#1F7A55', mint: '#8CC5A6', red: '#C2412D', coin: '#E3A82B', faint: '#8A9890', line: '#DCE4DE' };

export interface WeekPoint { week: string; budget: number; spent: number; state: 'done' | 'current' | 'upcoming' }

/** A round top for the axis, in cents, so the ticks are whole shillings. */
function niceTop(cents: number) {
  const ksh = Math.max(cents / 100, 10);
  const mag = 10 ** Math.floor(Math.log10(ksh));
  return ([1, 2, 4, 5, 8, 10].find((m) => m * mag >= ksh) ?? 10) * mag * 100;
}

/** Weeks 1 to 4 in one chart: bars for what was spent each week, and a line for that week's budget (its envelope). */
export default function WeeksChart({ points }: { points: WeekPoint[] }) {
  const top = niceTop(Math.max(...points.map((p) => Math.max(p.budget, p.spent)), 1) * 1.1);
  return (
    <ResponsiveContainer width="100%" height="100%">
      <ComposedChart data={points} margin={{ top: 12, right: 8, bottom: 0, left: 0 }}>
        <CartesianGrid stroke={C.line} vertical={false} />
        <XAxis dataKey="week" tickLine={false} axisLine={{ stroke: C.line }} tick={{ fontSize: 12, fill: C.faint }} />
        <YAxis tickLine={false} axisLine={false} width={62} domain={[0, top]} ticks={[0, top / 4, top / 2, (top * 3) / 4, top]}
          tick={{ fontSize: 10, fill: C.faint }} tickFormatter={(v: number) => kesCompact(v)} />
        <Bar dataKey="spent" radius={[5, 5, 0, 0]} maxBarSize={44} isAnimationActive={false}>
          {points.map((p) => <Cell key={p.week} fill={p.spent > p.budget ? C.red : p.state === 'current' ? C.leaf : C.mint} />)}
        </Bar>
        <Line dataKey="budget" stroke={C.coin} strokeWidth={2.5} isAnimationActive={false}
          dot={{ r: 4, fill: C.coin, stroke: '#fff', strokeWidth: 1.5 }} activeDot={{ r: 5 }} />
        <Tooltip content={<Tip />} cursor={{ fill: 'rgba(31,122,85,0.08)' }} />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

function Tip({ active, payload }: { active?: boolean; payload?: { payload: WeekPoint }[] }) {
  const p = active ? payload?.[0]?.payload : undefined;
  if (!p) return null;
  const left = p.budget - p.spent;
  return (
    <div className="rounded-xl border border-line bg-surface px-3 py-2 text-xs shadow-card">
      <p className="font-semibold text-heading">{p.week}{p.state === 'current' ? ' (this week)' : p.state === 'upcoming' ? ' (coming)' : ''}</p>
      <p>Budget: <span className="num">{kes(p.budget)}</span></p>
      <p>Spent: <span className="num">{kes(p.spent)}</span></p>
      {p.state !== 'upcoming' && <p className={left < 0 ? 'text-overspend' : 'text-leaf'}>{left < 0 ? `${kes(-left)} over budget` : `${kes(left)} left`}</p>}
    </div>
  );
}
