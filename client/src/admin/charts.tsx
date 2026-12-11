import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, ComposedChart, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { kes, kesCompact } from '../lib/format';
import { useChartColors } from './theme';

export type Interval = 'day' | 'week' | 'month';
export function periodLabel(period: string, interval: Interval, long = false) {
  const d = new Date(`${period}T12:00:00Z`);
  if (interval === 'month') return new Intl.DateTimeFormat('en-KE', { month: long ? 'long' : 'short', year: '2-digit', timeZone: 'UTC' }).format(d);
  const s = new Intl.DateTimeFormat('en-KE', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(d);
  return interval === 'week' ? (long ? `Week of ${s}` : s) : s;
}

function useAxes() {
  const c = useChartColors();
  const tick = { fontSize: 11, fill: c.axis, fontFamily: 'DM Mono' };
  return { c, tick, tooltip: { contentStyle: { background: c.tooltipBg, border: `1px solid ${c.grid}`, borderRadius: 12, fontSize: 12, color: c.text }, itemStyle: { color: c.text }, labelStyle: { color: c.text, fontWeight: 600 } } };
}

const describe = (rows: Record<string, unknown>[], keys: string[]) =>
  rows.slice(-6).map((r) => keys.map((k) => `${k} ${String(r[k])}`).join(', ')).join('; ');

/** Count over time (registrations, active users). */
export function CountChart({ data, interval, name, height = 240, kind = 'area' }: {
  data: { period: string; count: number }[]; interval: Interval; name: string; height?: number; kind?: 'area' | 'bar';
}) {
  const { c, tick, tooltip } = useAxes();
  const common = { data, margin: { top: 8, right: 8, bottom: 0, left: -18 } };
  return (
    <div style={{ height }} role="img" aria-label={`${name} over time. Most recent: ${describe(data, ['period', 'count'])}`}>
      <ResponsiveContainer>
        {kind === 'bar' ? (
          <BarChart {...common}>
            <CartesianGrid stroke={c.grid} vertical={false} />
            <XAxis dataKey="period" tick={tick} tickLine={false} axisLine={{ stroke: c.grid }} tickFormatter={(p: string) => periodLabel(p, interval)} minTickGap={16} />
            <YAxis allowDecimals={false} tick={tick} tickLine={false} axisLine={false} />
            <Tooltip {...tooltip} cursor={{ fill: c.soft, opacity: 0.4 }} labelFormatter={(p: string) => periodLabel(p, interval, true)} formatter={(v: number) => [v.toLocaleString(), name]} />
            <Bar dataKey="count" fill={c.primary} radius={[5, 5, 0, 0]} maxBarSize={26} />
          </BarChart>
        ) : (
          <AreaChart {...common}>
            <defs><linearGradient id={`g-${name}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={c.primary} stopOpacity={0.3} /><stop offset="100%" stopColor={c.primary} stopOpacity={0} /></linearGradient></defs>
            <CartesianGrid stroke={c.grid} vertical={false} />
            <XAxis dataKey="period" tick={tick} tickLine={false} axisLine={{ stroke: c.grid }} tickFormatter={(p: string) => periodLabel(p, interval)} minTickGap={16} />
            <YAxis allowDecimals={false} tick={tick} tickLine={false} axisLine={false} />
            <Tooltip {...tooltip} labelFormatter={(p: string) => periodLabel(p, interval, true)} formatter={(v: number) => [v.toLocaleString(), name]} />
            <Area dataKey="count" stroke={c.primary} strokeWidth={2} fill={`url(#g-${name})`} />
          </AreaChart>
        )}
      </ResponsiveContainer>
    </div>
  );
}

/** Recorded income and expenses per period. */
export function VolumeChart({ data, interval, height = 260 }: {
  data: { period: string; incomeCents: number; expenseCents: number }[]; interval: Interval; height?: number;
}) {
  const { c, tick, tooltip } = useAxes();
  return (
    <div style={{ height }} role="img" aria-label={`Recorded income and expenses. Most recent: ${describe(data, ['period', 'incomeCents', 'expenseCents'])}`}>
      <ResponsiveContainer>
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 4 }} barGap={1}>
          <CartesianGrid stroke={c.grid} vertical={false} />
          <XAxis dataKey="period" tick={tick} tickLine={false} axisLine={{ stroke: c.grid }} tickFormatter={(p: string) => periodLabel(p, interval)} minTickGap={16} />
          <YAxis tick={tick} tickLine={false} axisLine={false} width={64} tickFormatter={(v: number) => kesCompact(v)} />
          <Tooltip {...tooltip} cursor={{ fill: c.soft, opacity: 0.4 }} labelFormatter={(p: string) => periodLabel(p, interval, true)}
            formatter={(v: number, k: string) => [kes(v), k === 'incomeCents' ? 'Income recorded' : 'Expenses recorded']} />
          <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} formatter={(k: string) => (k === 'incomeCents' ? 'Income recorded' : 'Expenses recorded')} />
          <Bar dataKey="incomeCents" fill={c.primary} radius={[4, 4, 0, 0]} maxBarSize={18} />
          <Bar dataKey="expenseCents" fill={c.coin} radius={[4, 4, 0, 0]} maxBarSize={18} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Successful vs failed / pending / reversed per period. */
export function StatusChart({ data, interval, height = 240 }: {
  data: { period: string; successful: number; failed: number; pending: number; reversed: number }[]; interval: Interval; height?: number;
}) {
  const { c, tick, tooltip } = useAxes();
  const names: Record<string, string> = { successful: 'Successful', failed: 'Failed', pending: 'Pending', reversed: 'Reversed' };
  return (
    <div style={{ height }} role="img" aria-label={`Transactions by status. Most recent: ${describe(data, ['period', 'successful', 'failed', 'pending', 'reversed'])}`}>
      <ResponsiveContainer>
        <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -12 }}>
          <CartesianGrid stroke={c.grid} vertical={false} />
          <XAxis dataKey="period" tick={tick} tickLine={false} axisLine={{ stroke: c.grid }} tickFormatter={(p: string) => periodLabel(p, interval)} minTickGap={16} />
          <YAxis allowDecimals={false} tick={tick} tickLine={false} axisLine={false} />
          <Tooltip {...tooltip} labelFormatter={(p: string) => periodLabel(p, interval, true)} formatter={(v: number, k: string) => [v.toLocaleString(), names[k] ?? k]} />
          <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} formatter={(k: string) => names[k] ?? k} />
          <Line dataKey="successful" stroke={c.primary} strokeWidth={2} dot={false} />
          <Line dataKey="failed" stroke={c.red} strokeWidth={2} dot={false} />
          <Line dataKey="pending" stroke={c.coin} strokeWidth={2} dot={false} strokeDasharray="4 3" />
          <Line dataKey="reversed" stroke={c.slate} strokeWidth={2} dot={false} strokeDasharray="2 3" />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Share of a total, as a donut with a legend list beside it. */
export function Breakdown({ rows, height = 220, money = true }: { rows: { name: string; value: number }[]; height?: number; money?: boolean }) {
  const { c, tooltip } = useAxes();
  const total = rows.reduce((s, r) => s + r.value, 0) || 1;
  return (
    <div className="grid items-center gap-4 sm:grid-cols-[180px_1fr]" role="img" aria-label={rows.map((r) => `${r.name}: ${Math.round((r.value / total) * 100)}%`).join(', ')}>
      <div style={{ height: Math.min(height, 180) }}>
        <ResponsiveContainer>
          <PieChart>
            <Pie data={rows} dataKey="value" nameKey="name" innerRadius="58%" outerRadius="95%" paddingAngle={1.5} stroke="none" isAnimationActive={false}>
              {rows.map((r, i) => <Cell key={r.name} fill={c.series[i % c.series.length]} />)}
            </Pie>
            <Tooltip {...tooltip} formatter={(v: number, n: string) => [money ? kes(v) : v.toLocaleString(), n]} />
          </PieChart>
        </ResponsiveContainer>
      </div>
      <ul className="space-y-1.5 text-sm">
        {rows.map((r, i) => (
          <li key={r.name} className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: c.series[i % c.series.length] }} />
            <span className="min-w-0 flex-1 truncate">{r.name}</span>
            <span className="num text-xs text-ink-soft">{money ? kesCompact(r.value) : r.value.toLocaleString()}</span>
            <span className="num w-11 text-right text-xs text-ink-faint">{Math.round((r.value / total) * 100)}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The status strip: one bar split by transaction status, sized by count. Shows at a glance how
 * much of what was recorded actually stands.
 */
export function StatusStrip({ counts }: { counts: { successful: number; pending: number; failed: number; reversed: number } }) {
  const c = useChartColors();
  const parts = [
    { k: 'Successful', v: counts.successful, color: c.primary },
    { k: 'Pending', v: counts.pending, color: c.coin },
    { k: 'Failed', v: counts.failed, color: c.red },
    { k: 'Reversed', v: counts.reversed, color: c.slate },
  ];
  const total = parts.reduce((s, p) => s + p.v, 0);
  return (
    <div>
      <div className="flex h-3 overflow-hidden rounded-full bg-sunken" role="img" aria-label={parts.map((p) => `${p.k} ${p.v}`).join(', ')}>
        {total > 0 && parts.filter((p) => p.v > 0).map((p) => (
          <div key={p.k} style={{ width: `${Math.max((p.v / total) * 100, 0.6)}%`, background: p.color }} />
        ))}
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1.5 text-sm">
        {parts.map((p) => (
          <div key={p.k} className="flex items-center gap-2">
            <span className="h-2 w-2 rounded-full" style={{ background: p.color }} />
            <dt className="text-ink-soft">{p.k}</dt>
            <dd className="num ml-auto text-ink">{p.v.toLocaleString()}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/* ---------------------------------------------------------------------------------------------
 * Combined charts for the dashboard: each shows two related measures in one chart, drawn in two
 * different ways (bars with a line, or an area with a line), with a second scale where the units differ.
 * ------------------------------------------------------------------------------------------- */
type VolumePoint = { period: string; incomeCents: number; expenseCents: number; count: number };
type StatusPoint = { period: string; successful: number; failed: number; pending: number; reversed: number };

function Combo({ label, height, data, interval, children }: {
  label: string; height: number; data: Record<string, unknown>[]; interval: Interval; children: (ax: ReturnType<typeof useAxes>) => React.ReactNode;
}) {
  const ax = useAxes();
  return (
    <div style={{ height }} role="img" aria-label={label}>
      <ResponsiveContainer>
        <ComposedChart data={data} margin={{ top: 8, right: 4, bottom: 0, left: 4 }}>
          <CartesianGrid stroke={ax.c.grid} vertical={false} />
          <XAxis dataKey="period" tick={ax.tick} tickLine={false} axisLine={{ stroke: ax.c.grid }} tickFormatter={(p: string) => periodLabel(p, interval)} minTickGap={16} />
          {children(ax)}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Records logged per period (bars) and the average amount of a record (line, right scale). */
export function RecordsComboChart({ data, interval, height = 250 }: { data: VolumePoint[]; interval: Interval; height?: number }) {
  const rows = data.map((d) => ({ period: d.period, count: d.count, avgCents: d.count ? Math.round((d.incomeCents + d.expenseCents) / d.count) : null }));
  const names: Record<string, string> = { count: 'Records logged', avgCents: 'Average amount' };
  return (
    <Combo height={height} data={rows} interval={interval} label={`Records logged and average amount per record. Most recent: ${describe(rows, ['period', 'count', 'avgCents'])}`}>
      {({ c, tick, tooltip }) => <>
        <YAxis yAxisId="n" allowDecimals={false} tick={tick} tickLine={false} axisLine={false} width={40} />
        <YAxis yAxisId="kes" orientation="right" tick={{ ...tick, fill: c.coin }} tickLine={false} axisLine={false} width={60} tickFormatter={(v: number) => kesCompact(v)} />
        <Tooltip {...tooltip} cursor={{ fill: c.soft, opacity: 0.4 }} labelFormatter={(p: string) => periodLabel(p, interval, true)}
          formatter={(v: number, k: string) => [k === 'avgCents' ? kes(v) : v.toLocaleString(), names[k] ?? k]} />
        <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} formatter={(k: string) => names[k] ?? k} />
        <Bar yAxisId="n" dataKey="count" fill={c.primary} radius={[4, 4, 0, 0]} maxBarSize={22} />
        <Line yAxisId="kes" dataKey="avgCents" stroke={c.coin} strokeWidth={2.5} dot={{ r: 3 }} connectNulls />
      </>}
    </Combo>
  );
}

/** Money students recorded coming in (shaded area) against money going out (line), on one scale. */
export function IncomeSpendingComboChart({ data, interval, height = 250 }: { data: VolumePoint[]; interval: Interval; height?: number }) {
  const names: Record<string, string> = { incomeCents: 'Income recorded', expenseCents: 'Spending recorded' };
  return (
    <Combo height={height} data={data} interval={interval} label={`Income and spending recorded by students. Most recent: ${describe(data, ['period', 'incomeCents', 'expenseCents'])}`}>
      {({ c, tick, tooltip }) => <>
        <defs><linearGradient id="g-income" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={c.primary} stopOpacity={0.35} /><stop offset="100%" stopColor={c.primary} stopOpacity={0.02} /></linearGradient></defs>
        <YAxis tick={tick} tickLine={false} axisLine={false} width={64} tickFormatter={(v: number) => kesCompact(v)} />
        <Tooltip {...tooltip} labelFormatter={(p: string) => periodLabel(p, interval, true)} formatter={(v: number, k: string) => [kes(v), names[k] ?? k]} />
        <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} formatter={(k: string) => names[k] ?? k} />
        <Area dataKey="incomeCents" stroke={c.primary} strokeWidth={2} fill="url(#g-income)" />
        <Line dataKey="expenseCents" stroke={c.red} strokeWidth={2.5} dot={false} />
      </>}
    </Combo>
  );
}

/** New registrations per period (bars) and the total number of students (line, right scale). */
export function GrowthComboChart({ data, interval, baseline, height = 250 }: {
  data: { period: string; count: number }[]; interval: Interval; baseline: number; height?: number;
}) {
  let total = baseline;
  const rows = data.map((d) => ({ period: d.period, count: d.count, total: (total += d.count) }));
  const names: Record<string, string> = { count: 'New students', total: 'Total students' };
  return (
    <Combo height={height} data={rows} interval={interval} label={`New registrations and total students. Most recent: ${describe(rows, ['period', 'count', 'total'])}`}>
      {({ c, tick, tooltip }) => <>
        <YAxis yAxisId="new" allowDecimals={false} tick={tick} tickLine={false} axisLine={false} width={36} />
        <YAxis yAxisId="all" orientation="right" allowDecimals={false} tick={{ ...tick, fill: c.deep }} tickLine={false} axisLine={false} width={44} />
        <Tooltip {...tooltip} cursor={{ fill: c.soft, opacity: 0.4 }} labelFormatter={(p: string) => periodLabel(p, interval, true)}
          formatter={(v: number, k: string) => [v.toLocaleString(), names[k] ?? k]} />
        <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} formatter={(k: string) => names[k] ?? k} />
        <Bar yAxisId="new" dataKey="count" fill={c.coin} radius={[4, 4, 0, 0]} maxBarSize={22} />
        <Line yAxisId="all" dataKey="total" stroke={c.deep} strokeWidth={2.5} dot={false} />
      </>}
    </Combo>
  );
}

/** Successful records per period (bars) and the success rate of settled records (line, right scale, %). */
export function OutcomeComboChart({ data, interval, height = 250 }: { data: StatusPoint[]; interval: Interval; height?: number }) {
  const rows = data.map((d) => ({ period: d.period, successful: d.successful, failed: d.failed,
    rate: d.successful + d.failed ? Math.round((d.successful / (d.successful + d.failed)) * 1000) / 10 : null }));
  const names: Record<string, string> = { successful: 'Successful', failed: 'Failed', rate: 'Success rate' };
  return (
    <Combo height={height} data={rows} interval={interval} label={`Successful and failed records and the success rate. Most recent: ${describe(rows, ['period', 'successful', 'failed', 'rate'])}`}>
      {({ c, tick, tooltip }) => <>
        <YAxis yAxisId="n" allowDecimals={false} tick={tick} tickLine={false} axisLine={false} width={40} />
        <YAxis yAxisId="pct" orientation="right" domain={[0, 100]} tick={{ ...tick, fill: c.deep }} tickLine={false} axisLine={false} width={44} tickFormatter={(v: number) => `${v}%`} />
        <Tooltip {...tooltip} cursor={{ fill: c.soft, opacity: 0.4 }} labelFormatter={(p: string) => periodLabel(p, interval, true)}
          formatter={(v: number, k: string) => [k === 'rate' ? `${v}%` : v.toLocaleString(), names[k] ?? k]} />
        <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} formatter={(k: string) => names[k] ?? k} />
        <Bar yAxisId="n" dataKey="successful" stackId="s" fill={c.primary} maxBarSize={22} />
        <Bar yAxisId="n" dataKey="failed" stackId="s" fill={c.red} radius={[4, 4, 0, 0]} maxBarSize={22} />
        <Line yAxisId="pct" dataKey="rate" stroke={c.deep} strokeWidth={2.5} strokeDasharray="5 3" dot={{ r: 3 }} connectNulls />
      </>}
    </Combo>
  );
}
