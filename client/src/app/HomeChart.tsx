import { CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { kes, kesCompact } from '../lib/format';

const C = { forest: '#0F3D2E', leaf: '#1F7A55', mint: '#8CC5A6', red: '#C2412D', coin: '#E3A82B', faint: '#8A9890', line: '#DCE4DE' };

export interface DayPoint {
  day: string;      // short weekday, e.g. "Tue"
  spent: number;    // cents spent that day
  total: number;    // cents spent from the first day shown up to this day
  isToday: boolean;
}

/**
 * Two views of the same seven days in one chart: a line for what was spent each day, read against
 * today's limit (dashed), and a line for the running total, on its own scale on the right.
 */
/** A round top for an axis in cents: 1, 2, 4, 5 or 8 times a power of ten shillings, so the ticks are whole numbers. */
function niceTop(cents: number) {
  const ksh = Math.max(cents / 100, 10);
  const mag = 10 ** Math.floor(Math.log10(ksh));
  const step = [1, 2, 4, 5, 8, 10].find((m) => m * mag >= ksh) ?? 10;
  return step * mag * 100;
}

export default function HomeChart({ points, limitCents }: { points: DayPoint[]; limitCents: number }) {
  const topDay = niceTop(Math.max(limitCents, ...points.map((p) => p.spent)) * 1.1);
  // with no spending yet, scale the running total to a week at today's limit so the right axis still reads sensibly
  const topTotal = niceTop(Math.max(points[points.length - 1]?.total ?? 0, limitCents * 7) * 1.05);
  return (
    <ResponsiveContainer width="100%" height={200}>
      <ComposedChart data={points} margin={{ top: 12, right: 4, bottom: 0, left: 0 }}>
        <CartesianGrid stroke={C.line} vertical={false} />
        <XAxis dataKey="day" tickLine={false} axisLine={{ stroke: C.line }} tick={{ fontSize: 11, fill: C.faint }} padding={{ left: 10, right: 10 }} />
        <YAxis yAxisId="day" tickLine={false} axisLine={false} width={66} domain={[0, topDay]} ticks={[0, topDay / 4, topDay / 2, (topDay * 3) / 4, topDay]}
          tick={{ fontSize: 10, fill: C.faint }} tickFormatter={(v: number) => kesCompact(v)} />
        <YAxis yAxisId="total" orientation="right" tickLine={false} axisLine={false} width={66}
          domain={[0, topTotal]} ticks={[0, topTotal / 4, topTotal / 2, (topTotal * 3) / 4, topTotal]}
          tick={{ fontSize: 10, fill: C.leaf }} tickFormatter={(v: number) => kesCompact(v)} />
        <Line yAxisId="day" dataKey="spent" stroke={C.leaf} strokeWidth={3} isAnimationActive={false}
          dot={<DayDot limitCents={limitCents} />} activeDot={{ r: 6, fill: C.leaf, stroke: '#fff', strokeWidth: 2 }} />
        <ReferenceLine yAxisId="day" y={limitCents} stroke={C.forest} strokeDasharray="5 4" strokeWidth={1.5} />
        <Line yAxisId="total" dataKey="total" stroke={C.coin} strokeWidth={2.5} isAnimationActive={false}
          dot={{ r: 3.5, fill: C.coin, stroke: '#fff', strokeWidth: 1.5 }} activeDot={{ r: 5 }} />
        <Tooltip content={<Tip limitCents={limitCents} />} cursor={{ stroke: C.line, strokeWidth: 1.5 }} />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

/** A point on the daily line: red on a day that went over today's limit. */
function DayDot({ cx, cy, index, payload, limitCents }: { cx?: number; cy?: number; index?: number; payload?: DayPoint; limitCents: number }) {
  if (cx == null || cy == null || !payload) return <g key={`d${index}`} />;
  const over = payload.spent > limitCents;
  return <circle key={`d${index}`} cx={cx} cy={cy} r={over ? 5.5 : 4} fill={over ? C.red : C.leaf} stroke="#fff" strokeWidth={2} />;
}

function Tip({ active, payload, limitCents }: { active?: boolean; payload?: { payload: DayPoint }[]; limitCents: number }) {
  const p = active ? payload?.[0]?.payload : undefined;
  if (!p) return null;
  const over = p.spent - limitCents;
  return (
    <div className="rounded-xl border border-line bg-surface px-3 py-2 text-xs shadow-card">
      <p className="font-semibold text-heading">{p.day}{p.isToday ? ' (today)' : ''}</p>
      <p>Spent that day: <span className="num">{kes(p.spent)}</span></p>
      <p>Running total: <span className="num">{kes(p.total)}</span></p>
      <p className={over > 0 ? 'text-overspend' : 'text-leaf'}>{over > 0 ? `${kes(over)} over today's limit` : 'Within today\'s limit'}</p>
    </div>
  );
}
