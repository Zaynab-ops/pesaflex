import { Link, useNavigate } from 'react-router-dom';
import type { DashboardResponse } from '@shared/admin';
import { api, qs } from '../../lib/api';
import { date, kes } from '../../lib/format';
import { useAsync } from '../../lib/useAsync';
import { GrowthComboChart, IncomeSpendingComboChart, OutcomeComboChart, RecordsComboChart, StatusStrip, type Interval } from '../charts';
import { useAdmin } from '../session';
import { Badge, Card, DataTable, DateRange, ErrorBox, Kpi, Page, presetRange, Ref, TxnStatusBadge, useUrlFilters } from '../ui';

const intervalFor = (from: string, to: string): Interval => {
  const days = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
  return days <= 62 ? 'day' : days <= 370 ? 'week' : 'month';
};

export default function Dashboard() {
  const def = presetRange('30d');
  const [f, set] = useUrlFilters({ from: def.from, to: def.to });
  const { can } = useAdmin();
  const nav = useNavigate();
  const { data: d, error, loading, reload } = useAsync(() => api.get<DashboardResponse>(`/api/admin/dashboard${qs(f)}`), [f.from, f.to]);
  const interval = intervalFor(f.from, f.to);
  const t = d?.transactions;
  const settled = t ? t.successful + t.failed : 0;

  return (
    <Page eyebrow={`${date(f.from + 'T12:00:00Z')} – ${date(f.to + 'T12:00:00Z')}`} title="Dashboard"
      actions={<><DateRange from={f.from} to={f.to} onChange={(r) => set(r)} /><button className="btn-ghost" onClick={reload}>Refresh</button></>}>
      <ErrorBox error={error} onRetry={reload} />

      {/* thesis line: the one number that sums up the period */}
      <section className="card mb-4 overflow-hidden">
        <div className="grid gap-6 p-5 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] lg:p-6">
          <div>
            <p className="eyebrow">Recorded volume in this period</p>
            {d ? (
              <p className="num mt-2 text-[34px] font-medium leading-none text-heading sm:text-[44px]">{kes(t!.volumeCents)}</p>
            ) : <div className="mt-2 h-11 w-64 animate-pulse rounded bg-mint" />}
            <p className="mt-2 text-sm text-ink-soft">
              {d ? <>
                <span className="num text-ink">{kes(t!.incomeCents)}</span> income and <span className="num text-ink">{kes(t!.expenseCents)}</span> spending logged by students,
                across <span className="num text-ink">{t!.total.toLocaleString()}</span> records. PesaFlex does not hold or move this money.
              </> : ' '}
            </p>
          </div>
          <div className="lg:border-l lg:border-line lg:pl-6">
            <div className="mb-3 flex items-baseline justify-between">
              <p className="eyebrow">Transaction status</p>
              <p className="text-xs text-ink-soft">Success rate <span className="num font-semibold text-ink">{settled ? `${((t!.successful / settled) * 100).toFixed(1)}%` : '—'}</span></p>
            </div>
            {t ? <StatusStrip counts={t} /> : <div className="h-14 animate-pulse rounded bg-mint" />}
            {t && t.pending + t.failed === 0 && (
              <p className="mt-3 text-xs text-ink-faint">No pending or failed records: students log payments made elsewhere. These states appear once a payment provider such as M-Pesa Daraja is connected.</p>
            )}
          </div>
        </div>
      </section>

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi loading={loading && !d} label="Registered students" value={d?.users.total.toLocaleString()} sub={d && `${d.users.newInRange.toLocaleString()} new in this period`} tone="good" />
        <Kpi loading={loading && !d} label="Active students (30 days)" value={d?.users.active30d.toLocaleString()} sub={d && `${d.activity.today} today · ${d.activity.last7d} this week`} />
        <Kpi loading={loading && !d} label="Successful records" value={t?.successful.toLocaleString()} sub={t && `${t.reversed} reversed`} />
        <Kpi loading={loading && !d} label="Needs attention" value={d ? (d.users.flagged + d.openTickets + (t?.pending ?? 0) + (t?.failed ?? 0)).toLocaleString() : undefined}
          sub={d && `${d.users.flagged} flagged · ${d.openTickets} open tickets · ${t!.failed} failed`} tone={d && d.users.flagged + d.openTickets > 0 ? 'warn' : 'default'} />
      </div>

      {/* four combined charts: each puts two related measures in one chart, drawn differently */}
      <div className="mb-4 grid gap-4 xl:grid-cols-2">
        <Card title="Income vs spending" aside={<span className="eyebrow">Area: income · line: spending</span>}>
          {d ? <IncomeSpendingComboChart data={d.volume} interval={interval} /> : <div className="h-[250px] animate-pulse rounded bg-mint" />}
        </Card>
        <Card title="Records and average amount" aside={<span className="eyebrow">Bars: records · line: average</span>}>
          {d ? <RecordsComboChart data={d.volume} interval={interval} /> : <div className="h-[250px] animate-pulse rounded bg-mint" />}
        </Card>
        <Card title="Student growth" aside={<span className="eyebrow">Bars: new · line: total</span>}>
          {d ? <GrowthComboChart data={d.registrations} interval={interval} baseline={d.users.total - d.users.newInRange} /> : <div className="h-[250px] animate-pulse rounded bg-mint" />}
        </Card>
        <Card title="Transaction outcomes" aside={<span className="eyebrow">Bars: counts · line: success rate</span>}>
          {d ? <OutcomeComboChart data={d.statusSeries} interval={interval} /> : <div className="h-[250px] animate-pulse rounded bg-mint" />}
        </Card>
      </div>

      {can('reports.view') && <GroupsCard />}

      <div className="grid gap-4">
        <Card title="Latest transactions" pad={false} aside={can('transactions.view') && <Link to="/admin/transactions" className="mr-4 text-sm font-semibold text-leaf hover:underline sm:mr-5">View all</Link>}>
          <DataTable label="Latest transactions" minWidth={560} rows={d?.recentTransactions} loading={loading} rowKey={(r) => r.id}
            onRowClick={can('transactions.view') ? (r) => nav(`/admin/transactions?q=${r.reference}`) : undefined}
            columns={[
              { key: 'ref', header: 'Reference', cell: (r) => <Ref value={r.reference} /> },
              { key: 'who', header: 'Student', cell: (r) => <span className="block max-w-[160px] truncate">{r.userName}</span> },
              { key: 'amt', header: 'Amount', className: 'text-right', cell: (r) => <span className={`num ${r.type === 'income' ? 'text-leaf' : ''}`}>{r.type === 'income' ? '+' : '−'}{kes(r.amountCents, r.amountCents % 100 !== 0)}</span> },
              { key: 'st', header: 'Status', cell: (r) => <TxnStatusBadge status={r.status} />, hideBelow: 'sm' },
            ]} />
        </Card>
      </div>
    </Page>
  );
}

interface GroupsSummary {
  mpesaMode: 'off' | 'simulate' | 'sandbox' | 'production'; groups: number; members: number;
  ledger: { contributedCents: number; lentCents: number; repaidCents: number; paidOutCents: number };
  loans: Record<string, { count: number; principalCents: number }>;
  overdue: { instalments: number; owedCents: number };
  payments30d: Record<string, number>;
}
const MODE: Record<GroupsSummary['mpesaMode'], [string, 'green' | 'amber' | 'neutral']> = {
  production: ['M-Pesa live', 'green'], sandbox: ['Daraja sandbox', 'amber'], simulate: ['M-Pesa simulation: no real money', 'amber'], off: ['M-Pesa off', 'neutral'],
};
/** Chamas and peer loans in totals only: staff never see one student's group records here. */
function GroupsCard() {
  const { data: g } = useAsync(() => api.get<GroupsSummary>('/api/admin/groups/summary'), []);
  if (!g) return null;
  const open = ['voting', 'approved', 'disbursing'].reduce((n, k) => n + (g.loans[k]?.count ?? 0), 0);
  const out = g.loans.disbursed;
  const [label, tone] = MODE[g.mpesaMode];
  return (
    <Card title="Group savings and peer loans" className="mb-4" aside={<Badge tone={tone}>{label}</Badge>}>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <div><p className="eyebrow">Groups</p><p className="num text-xl font-semibold text-heading">{g.groups}</p><p className="text-xs text-ink-soft">{g.members} members</p></div>
        <div><p className="eyebrow">Contributed</p><p className="num text-xl font-semibold text-heading">{kes(g.ledger.contributedCents)}</p><p className="text-xs text-ink-soft">{kes(g.ledger.paidOutCents)} paid out</p></div>
        <div><p className="eyebrow">Out on loan</p><p className="num text-xl font-semibold text-heading">{kes(out?.principalCents ?? 0)}</p><p className="text-xs text-ink-soft">{out?.count ?? 0} loans · {open} waiting</p></div>
        <div><p className="eyebrow">Overdue</p><p className={`num text-xl font-semibold ${g.overdue.instalments ? 'text-overspend' : 'text-heading'}`}>{g.overdue.instalments}</p><p className="text-xs text-ink-soft">{kes(g.overdue.owedCents)} owed</p></div>
        <div><p className="eyebrow">M-Pesa (30 days)</p><p className="num text-xl font-semibold text-heading">{g.payments30d.success ?? 0}</p><p className="text-xs text-ink-soft">{g.payments30d.failed ?? 0} failed · {g.payments30d.pending ?? 0} pending</p></div>
      </div>
      <p className="mt-3 text-xs text-ink-faint">Totals only. Members see their own group; staff do not see individual students' contributions or loans here.</p>
    </Card>
  );
}
