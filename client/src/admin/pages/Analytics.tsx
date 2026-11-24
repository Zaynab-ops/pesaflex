import type { AnalyticsResponse } from '@shared/admin';
import { QUICK_TAG_LABELS, type QuickTag } from '@shared/schemas';
import { TXN_SOURCE_LABELS } from '@shared/admin';
import { api, qs } from '../../lib/api';
import { kesCompact } from '../../lib/format';
import { useAsync } from '../../lib/useAsync';
import { Breakdown, CountChart, StatusChart, VolumeChart } from '../charts';
import { Card, DateRange, ErrorBox, Kpi, Page, presetRange, Select, useUrlFilters } from '../ui';

export default function Analytics() {
  const def = presetRange('90d');
  const [f, set] = useUrlFilters({ from: def.from, to: def.to, interval: 'week' });
  const { data: a, error, reload } = useAsync(() => api.get<AnalyticsResponse>(`/api/admin/analytics${qs(f)}`), [f.from, f.to, f.interval]);
  const interval = f.interval as 'day' | 'week' | 'month';
  const sum = (xs: { count: number }[] | undefined) => xs?.reduce((s, x) => s + x.count, 0) ?? 0;
  const ph = <div className="h-60 animate-pulse rounded bg-mint" />;

  return (
    <Page eyebrow="Overview" title="Analytics" description="How students use PesaFlex: sign-ups, activity, what they record and how."
      actions={<>
        <DateRange from={f.from} to={f.to} onChange={(r) => set(r)} />
        <Select label="Interval" value={f.interval} onChange={(interval) => set({ interval })}
          options={[{ value: 'day', label: 'By day' }, { value: 'week', label: 'By week' }, { value: 'month', label: 'By month' }]} />
      </>}>
      <ErrorBox error={error} onRetry={reload} />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi loading={!a} label="New students" value={sum(a?.registrations).toLocaleString()} sub="In the selected period" />
        <Kpi loading={!a} label="Records logged" value={sum(a?.volume).toLocaleString()} sub="All statuses" />
        <Kpi loading={!a} label="Students with a plan" value={a?.planners.withPlan.toLocaleString()}
          sub={a && `${a.planners.activeStudents ? Math.round((a.planners.withPlan / a.planners.activeStudents) * 100) : 0}% of active accounts`} tone="good" />
        <Kpi loading={!a} label="M-Pesa imports" value={a ? `${Math.round(((a.sources.find((s) => s.source === 'mpesa_sms')?.count ?? 0) / Math.max(1, a.sources.reduce((s, x) => s + x.count, 0))) * 100)}%` : undefined}
          sub="Share of successful records from pasted SMS" />
      </div>
      <div className="mb-4 grid gap-4 xl:grid-cols-2">
        <Card title="Registrations">{a ? <CountChart data={a.registrations} interval={interval} name="Registrations" kind="bar" /> : ph}</Card>
        <Card title="Active students" aside={<span className="eyebrow">Distinct students who used the app</span>}>{a ? <CountChart data={a.activeUsers} interval={interval} name="Active students" /> : ph}</Card>
      </div>
      <div className="mb-4 grid gap-4 xl:grid-cols-2">
        <Card title="Transaction volume over time">{a ? <VolumeChart data={a.volume} interval={interval} /> : ph}</Card>
        <Card title="Successful vs failed">{a ? <StatusChart data={a.statusSeries} interval={interval} height={260} /> : ph}</Card>
      </div>
      <div className="grid gap-4 xl:grid-cols-3">
        <Card title="Spending by category">{a ? <Breakdown rows={a.categories.filter((c) => c.categoryId).map((c) => ({ name: c.name, value: c.amountCents }))} /> : ph}</Card>
        <Card title="Income by source tag">{a ? <Breakdown rows={a.tags.map((t) => ({ name: QUICK_TAG_LABELS[t.tag as QuickTag] ?? t.tag, value: t.amountCents }))} /> : ph}</Card>
        <Card title="How records are entered">
          {a ? (
            <ul className="space-y-3">
              {a.sources.map((s) => {
                const total = a.sources.reduce((x, y) => x + y.count, 0) || 1;
                return (
                  <li key={s.source}>
                    <div className="flex justify-between text-sm"><span>{TXN_SOURCE_LABELS[s.source]}</span><span className="num text-ink-soft">{s.count.toLocaleString()} · {kesCompact(s.amountCents)}</span></div>
                    <div className="mt-1 h-2 overflow-hidden rounded-full bg-sunken"><div className="h-full rounded-full bg-leaf" style={{ width: `${(s.count / total) * 100}%` }} /></div>
                  </li>
                );
              })}
            </ul>
          ) : ph}
        </Card>
      </div>
    </Page>
  );
}
