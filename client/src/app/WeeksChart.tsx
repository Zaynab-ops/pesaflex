import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { kes, kesCompact } from '../lib/format';

const C = { leaf: '#1F7A55', red: '#C2412D', coin: '#E3A82B', faint: '#8A9890', line: '#DCE4DE' };

export interface WeekPoint { week: string; budget: number; spent: number; state: 'done' | 'current' | 'upcoming' }

/** A round top for the axis, in cents, so the ticks are whole shillings. */
function niceTop(cents: number) {
  const ksh = Math.max(cents / 100, 10);
  const mag = 10 ** Math.floor(Math.log10(ksh));
  return ([1, 2, 4, 5, 8, 10].find((m) => m * mag >= ksh) ?? 10) * mag * 100;
}

interface DotProps { cx?: number; cy?: number; index?: number; payload?: WeekPoint & { shown: number | null } }

/** A point on the spent line: red when that week went over its budget. */
function SpentDot({ cx, cy, index, payload }: DotProps) {
  if (cx == null || cy == null || payload?.shown == null) return <g key={`d${index}`} />;
  const over = payload.spent > payload.budget;
  return <circle key={`d${index}`} cx={cx} cy={cy} r={over ? 5.5 : 4.5} fill={over ? C.red : C.leaf} stroke="#fff" strokeWidth={2} />;
}

/** Weeks 1 to 4 as two lines: what was spent each week, and that week's budget (its envelope). */
export default function WeeksChart({ points }: { points: WeekPoint[] }) {
  const top = niceTop(Math.max(...points.map((p) => Math.max(p.budget, p.spent)), 1) * 1.1);
  // weeks still to come have no spending yet, so the spent line stops at this week
  const data = points.map((p) => ({ ...p, shown: p.state === 'upcoming' ? null : p.spent }));
  return (
    <ResponsiveContainer width="100%" height="100%">
      <LineChart data={data} margin={{ top: 12, right: 16, bottom: 0, left: 0 }}>
        <CartesianGrid stroke={C.line} vertical={false} />
        <XAxis dataKey="week" tickLine={false} axisLine={{ stroke: C.line }} tick={{ fontSize: 12, fill: C.faint }} padding={{ left: 18, right: 18 }} />
        <YAxis tickLine={false} axisLine={false} width={62} domain={[0, top]} ticks={[0, top / 4, top / 2, (top * 3) / 4, top]}
          tick={{ fontSize: 10, fill: C.faint }} tickFormatter={(v: number) => kesCompact(v)} />
        <Line dataKey="budget" stroke={C.coin} strokeWidth={2.5} strokeDasharray="6 4" isAnimationActive={false}
          dot={{ r: 3.5, fill: C.coin, stroke: '#fff', strokeWidth: 1.5 }} activeDot={{ r: 5 }} />
        <Line dataKey="shown" stroke={C.leaf} strokeWidth={3} isAnimationActive={false} connectNulls={false}
          dot={<SpentDot />} activeDot={{ r: 6, fill: C.leaf, stroke: '#fff', strokeWidth: 2 }} />
        <Tooltip content={<Tip />} cursor={{ stroke: C.line, strokeWidth: 1.5 }} />
      </LineChart>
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
