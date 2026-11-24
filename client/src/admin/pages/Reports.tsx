import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { ReportResponse } from '@shared/admin';
import { api, download, qs } from '../../lib/api';
import { date, dateTime, kes } from '../../lib/format';
import { useAsync } from '../../lib/useAsync';
import { Breakdown, StatusChart, VolumeChart, periodLabel } from '../charts';
import { useAdmin } from '../session';
import { Card, DataTable, DateRange, EmptyState, ErrorBox, Page, presetRange, Ref, Select, Tabs, TxnStatusBadge, useToast, useUrlFilters } from '../ui';

const rate = (x: number | null) => (x === null ? '—' : `${(x * 100).toFixed(1)}%`);

/** One of the four money figures, with the plain-language definition beside it. */
function Money({ label, value, children, muted }: { label: string; value: string; children: React.ReactNode; muted?: boolean }) {
  return (
    <div className={`card p-4 ${muted ? 'bg-sunken' : ''}`}>
      <p className="eyebrow">{label}</p>
      <p className={`num mt-1.5 text-[22px] ${muted ? 'text-ink-soft' : 'text-ink'}`}>{value}</p>
      <p className="mt-1 text-xs leading-relaxed text-ink-soft">{children}</p>
    </div>
  );
}

export default function Reports() {
  const { can } = useAdmin();
  const toast = useToast();
  const def = presetRange('30d');
  const [f, set] = useUrlFilters({ from: def.from, to: def.to, granularity: 'day', categoryId: '' });
  const [tab, setTab] = useState<'periods' | 'failed' | 'students' | 'categories'>('periods');
  const params = { from: f.from, to: f.to, granularity: f.granularity, categoryId: f.categoryId || undefined };
  const { data: r, error, loading, reload } = useAsync(() => api.get<ReportResponse>(`/api/admin/reports${qs(params)}`), [f.from, f.to, f.granularity, f.categoryId]);
  const cats = useAsync(() => api.get<{ categories: { id: string; name: string }[] }>('/api/admin/transactions/categories'), []);
  const g = f.granularity as 'day' | 'week' | 'month';
  const s = r?.summary;

  async function exportCsv() {
    try { await download(`/api/admin/reports/export.csv${qs({ ...params, kind: tab })}`); toast('Report downloaded'); }
    catch (e) { toast((e as Error).message, 'err'); }
  }

  return (
    <Page eyebrow="Finance" title="Financial reports"
      description={`${date(f.from + 'T12:00:00Z')} – ${date(f.to + 'T12:00:00Z')}${f.categoryId && cats.data ? ` · ${cats.data.categories.find((c) => c.id === f.categoryId)?.name ?? ''}` : ''}`}
      actions={can('reports.export') && <button className="btn-ghost" onClick={() => void exportCsv()}>Download this table (CSV)</button>}>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <DateRange from={f.from} to={f.to} onChange={(x) => set(x)} />
        <Select label="Group by" value={f.granularity} onChange={(granularity) => set({ granularity })}
          options={[{ value: 'day', label: 'Daily' }, { value: 'week', label: 'Weekly' }, { value: 'month', label: 'Monthly' }]} />
        <Select label="Category" value={f.categoryId} onChange={(categoryId) => set({ categoryId })}
          options={[{ value: '', label: 'All categories' }, ...(cats.data?.categories ?? []).map((c) => ({ value: c.id, label: c.name }))]} />
      </div>
      <ErrorBox error={error} onRetry={reload} />

      <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Money label="Recorded volume" value={s ? kes(s.recorded.volumeCents) : '…'}>
          Income plus spending students logged as successful: <span className="num">{s ? kes(s.recorded.incomeCents) : '…'}</span> in, <span className="num">{s ? kes(s.recorded.expenseCents) : '…'}</span> out.
        </Money>
        <Money label="Money moved by PesaFlex" value={s ? kes(s.moneyMovedCents) : '…'} muted={!s?.paymentProviderConnected}>
          {s?.paymentProviderConnected ? 'Payments PesaFlex processed through its payment provider.' : 'None: no payment provider is connected, so PesaFlex never moves money. Students record payments made elsewhere.'}
        </Money>
        <Money label="Platform revenue" value="Not applicable" muted>
          PesaFlex charges students no fees, so there is no revenue to report.
        </Money>
        <Money label="Students' recorded balances" value={s ? kes(s.studentNetBalancesCents) : '…'}>
          All-time recorded income minus spending across all students. Self-reported; PesaFlex holds no funds.
        </Money>
      </div>

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
        {(['successful', 'pending', 'failed', 'reversed'] as const).map((k) => (
          <div key={k} className="card p-4"><p className="eyebrow">{k}</p><p className="num mt-1 text-xl">{s ? s.statuses[k].toLocaleString() : '…'}</p></div>
        ))}
        <div className="card col-span-2 p-4 lg:col-span-1"><p className="eyebrow">Success rate</p><p className="num mt-1 text-xl">{s ? rate(s.successRate) : '…'}</p>
          <p className="text-xs text-ink-soft">Successful ÷ (successful + failed)</p></div>
      </div>

      <div className="mb-4 grid gap-4 xl:grid-cols-2">
        <Card title="Volume by period">{r ? <VolumeChart data={r.periods} interval={g} height={240} /> : <div className="h-60 animate-pulse rounded bg-mint" />}</Card>
        <Card title="Success and failure by period">{r ? <StatusChart data={r.periods} interval={g} /> : <div className="h-60 animate-pulse rounded bg-mint" />}</Card>
      </div>

      <Card pad={false}>
        <div className="px-4 sm:px-5">
          <Tabs label="Report tables" value={tab} onChange={setTab} items={[
            { value: 'periods', label: `${g === 'day' ? 'Daily' : g === 'week' ? 'Weekly' : 'Monthly'} report` },
            { value: 'failed', label: 'Failed and pending', count: r ? r.failed.length : undefined },
            { value: 'students', label: 'Student activity' },
            { value: 'categories', label: 'By category' },
          ]} />
        </div>
        {tab === 'periods' && (
          <DataTable label="Report by period" rows={r ? [...r.periods].reverse() : undefined} loading={loading} rowKey={(p) => p.period} minWidth={760}
            columns={[
              { key: 'p', header: 'Period', cell: (p) => <span className="whitespace-nowrap font-semibold">{periodLabel(p.period, g, true)}</span> },
              { key: 'n', header: 'Records', className: 'text-right', cell: (p) => <span className="num">{p.count.toLocaleString()}</span> },
              { key: 'ok', header: 'Successful', className: 'text-right', cell: (p) => <span className="num">{p.successful.toLocaleString()}</span> },
              { key: 'f', header: 'Failed', className: 'text-right', cell: (p) => <span className={`num ${p.failed ? 'text-overspend' : 'text-ink-faint'}`}>{p.failed}</span> },
              { key: 'pe', header: 'Pending', className: 'text-right', cell: (p) => <span className="num text-ink-faint">{p.pending}</span>, hideBelow: 'md' },
              { key: 'rv', header: 'Reversed', className: 'text-right', cell: (p) => <span className="num text-ink-faint">{p.reversed}</span>, hideBelow: 'md' },
              { key: 'rate', header: 'Success', className: 'text-right', cell: (p) => <span className="num">{rate(p.successRate)}</span> },
              { key: 'in', header: 'Income', className: 'text-right', cell: (p) => <span className="num text-leaf">{kes(p.incomeCents)}</span> },
              { key: 'out', header: 'Spending', className: 'text-right', cell: (p) => <span className="num">{kes(p.expenseCents)}</span> },
            ]} />
        )}
        {tab === 'failed' && (
          <DataTable label="Failed and pending transactions" rows={r?.failed} loading={loading} rowKey={(t) => t.id} minWidth={640}
            empty={<EmptyState title="No failed or pending transactions in this period">PesaFlex records payments students made elsewhere, so every record is final. Failed and pending payments will appear here once a payment provider (M-Pesa Daraja) is connected.</EmptyState>}
            columns={[
              { key: 'ref', header: 'Reference', cell: (t) => <Link to={`/admin/transactions?q=${t.reference}`}><Ref value={t.reference} /></Link> },
              { key: 'd', header: 'Date', cell: (t) => <span className="text-xs text-ink-soft">{dateTime(t.occurredAt)}</span> },
              { key: 'u', header: 'Student', cell: (t) => t.userEmail },
              { key: 'a', header: 'Amount', className: 'text-right', cell: (t) => <span className="num">{kes(t.amountCents)}</span> },
              { key: 's', header: 'Status', cell: (t) => <TxnStatusBadge status={t.status} /> },
            ]} />
        )}
        {tab === 'students' && (
          <DataTable label="Student financial activity" rows={r?.students} loading={loading} rowKey={(x) => x.userId} minWidth={720}
            empty={<EmptyState title="No student activity in this period" />}
            columns={[
              { key: 'n', header: 'Student', cell: (x) => <Link className="font-semibold hover:underline" to={`/admin/users/${x.userId}`}>{x.fullName}</Link> },
              { key: 'c', header: 'Records', className: 'text-right', cell: (x) => <span className="num">{x.count}</span> },
              { key: 'i', header: 'Income recorded', className: 'text-right', cell: (x) => <span className="num text-leaf">{kes(x.incomeCents)}</span> },
              { key: 'e', header: 'Spending recorded', className: 'text-right', cell: (x) => <span className="num">{kes(x.expenseCents)}</span> },
              { key: 'l', header: 'Last record', cell: (x) => <span className="text-xs text-ink-soft">{date(x.lastAt)}</span>, hideBelow: 'md' },
            ]} />
        )}
        {tab === 'categories' && (
          <div className="p-4 sm:p-5">
            {r && r.categories.length > 0
              ? <Breakdown rows={r.categories.map((c) => ({ name: c.name, value: c.amountCents }))} />
              : <EmptyState title="Nothing recorded in this period" />}
          </div>
        )}
      </Card>
    </Page>
  );
}
