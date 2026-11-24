import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { AuditRow, AuditVerifyResult } from '@shared/admin';
import type { Paged } from '@shared/schemas';
import { api, ApiError, qs } from '../../lib/api';
import { dateTime } from '../../lib/format';
import { useAsync } from '../../lib/useAsync';
import { useAdmin } from '../session';
import { Badge, Card, DataTable, DateRange, Drawer, EmptyState, ErrorBox, Field, Kpi, Page, Pagination, presetRange, Ref, SearchBox, Select, Tabs, useToast, useUrlFilters } from '../ui';

const GROUPS = [
  { value: '', label: 'All actions' }, { value: 'auth.', label: 'Sign-ins and passwords' }, { value: 'user.', label: 'Student accounts' },
  { value: 'transaction', label: 'Transactions and exports' }, { value: 'reports.', label: 'Report downloads' }, { value: 'support.', label: 'Support' },
  { value: 'staff.', label: 'Administrators' }, { value: 'settings.', label: 'Settings' }, { value: 'security.', label: 'Blocked access' },
  { value: 'category.', label: 'Categories' }, { value: 'tip.', label: 'Tips' }, { value: 'audit.', label: 'Audit checks' },
];

export default function AuditLogs() {
  const { can } = useAdmin();
  const [tab, setTab] = useState<'log' | 'security'>('log');
  return (
    <Page eyebrow="Platform" title="Audit logs"
      description="Append-only record of sign-ins, staff actions and blocked access. Each entry is chained to the one before it with a SHA-256 hash, so any change to past entries is detectable.">
      {can('security.view') && (
        <div className="mb-4"><Tabs label="Audit views" value={tab} onChange={setTab} items={[{ value: 'log', label: 'Activity log' }, { value: 'security', label: 'Security events' }]} /></div>
      )}
      {tab === 'log' ? <Log /> : <Security />}
    </Page>
  );
}

function Log() {
  const { can } = useAdmin();
  const toast = useToast();
  const def = presetRange('30d');
  const [f, set] = useUrlFilters({ action: '', result: '', actor: '', from: def.from, to: def.to, page: '1' });
  const page = Number(f.page) || 1;
  const { data, error, loading, reload } = useAsync(() => api.get<Paged<AuditRow>>(`/api/admin/audit-logs${qs({
    action: f.action || undefined, result: f.result || undefined, actor: f.actor || undefined, from: f.from, to: f.to, page, pageSize: 30,
  })}`), [f.action, f.result, f.actor, f.from, f.to, page]);
  const [open, setOpen] = useState<AuditRow | null>(null);
  const [verify, setVerify] = useState<AuditVerifyResult | null>(null);
  const [checking, setChecking] = useState(false);

  async function runVerify() {
    setChecking(true);
    try { setVerify(await api.post<AuditVerifyResult>('/api/admin/audit-logs/verify')); reload(); }
    catch (e) { toast(e instanceof ApiError ? e.message : 'Check failed', 'err'); }
    finally { setChecking(false); }
  }

  return (
    <>
      {can('audit.verify') && (
        <div className={`card mb-4 flex flex-wrap items-center gap-3 p-4 ${verify ? (verify.ok ? '!border-leaf/50' : '!border-overspend') : ''}`}>
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-heading">Integrity check</p>
            <p className="text-sm text-ink-soft">
              {!verify ? 'Recompute every hash in the chain to confirm no entry has been altered or removed.'
                : verify.ok ? <>All <span className="num">{verify.checked.toLocaleString()}</span> entries verified at {dateTime(verify.verifiedAt)}. The log is intact.</>
                : <span className="font-semibold text-overspend">The chain breaks at entry #{verify.firstBrokenId}. Entries from there on may have been altered. Preserve the database and investigate.</span>}
            </p>
          </div>
          <button className="btn-ghost" onClick={() => void runVerify()} disabled={checking}>{checking ? 'Checking…' : 'Verify integrity'}</button>
        </div>
      )}
      <ErrorBox error={error} onRetry={reload} />
      <div className="mb-3"><DateRange from={f.from} to={f.to} onChange={(r) => set(r)} /></div>
      <Card pad={false}>
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-4">
          <SearchBox label="Filter by staff email" placeholder="Staff or user email" value={f.actor} onChange={(actor) => set({ actor })} />
          <Select label="Action" value={f.action} onChange={(action) => set({ action })} options={GROUPS} />
          <Select label="Result" value={f.result} onChange={(result) => set({ result })} options={[{ value: '', label: 'Any result' }, { value: 'success', label: 'Succeeded' }, { value: 'failure', label: 'Failed' }, { value: 'denied', label: 'Denied' }]} />
        </div>
        <DataTable label="Audit log" rows={data?.items} loading={loading} rowKey={(r) => String(r.id)} onRowClick={setOpen} minWidth={860}
          empty={<EmptyState title="No entries match these filters" />}
          columns={[
            { key: 'id', header: '#', cell: (r) => <span className="num text-xs text-ink-faint">{r.id}</span> },
            { key: 'when', header: 'Date and time', cell: (r) => <span className="num whitespace-nowrap text-xs text-ink-soft">{dateTime(r.createdAt)}</span> },
            { key: 'who', header: 'Who', cell: (r) => <div><p className="max-w-[200px] truncate">{r.actorEmail ?? <span className="text-ink-faint">Not signed in</span>}</p>{r.actorRole && <p className="text-xs text-ink-faint">{r.actorRole.replace('_', ' ')}</p>}</div> },
            { key: 'act', header: 'Action', cell: (r) => <span className="num rounded-md bg-sunken px-1.5 py-0.5 text-xs">{r.action}</span> },
            { key: 'tgt', header: 'Record', cell: (r) => r.targetId ? <span className="num text-xs text-ink-soft">{r.targetType} {r.targetId.slice(0, 8)}</span> : <span className="text-ink-faint">—</span>, hideBelow: 'md' },
            { key: 'res', header: 'Result', cell: (r) => <Badge tone={r.result === 'success' ? 'green' : r.result === 'denied' ? 'red' : 'amber'}>{r.result}</Badge> },
            { key: 'ip', header: 'IP address', cell: (r) => <span className="num text-xs text-ink-faint">{r.ip ?? '—'}</span>, hideBelow: 'lg' },
          ]} />
        {data && <Pagination page={page} pageSize={data.pageSize} total={data.total} onPage={(p) => set({ page: String(p) }, false)} />}
      </Card>
      {open && (
        <Drawer title={`Audit entry #${open.id}`} onClose={() => setOpen(null)}>
          <dl>
            <Field label="Action"><span className="num">{open.action}</span></Field>
            <Field label="Result">{open.result}</Field>
            <Field label="When">{dateTime(open.createdAt)}</Field>
            <Field label="Who">{open.actorEmail ?? 'Not signed in'}{open.actorRole && <p className="text-xs text-ink-faint">{open.actorRole}</p>}</Field>
            <Field label="IP address"><span className="num">{open.ip ?? '—'}</span></Field>
            <Field label="Record">{open.targetId ? <>{open.targetType} <Ref value={open.targetId} short /></> : '—'}</Field>
          </dl>
          {open.targetType === 'user' && open.targetId && <Link className="mt-3 inline-block text-sm font-semibold text-leaf hover:underline" to={`/admin/users/${open.targetId}`}>Open account</Link>}
          <h3 className="mb-2 mt-5 text-sm font-semibold text-heading">Details</h3>
          <pre className="overflow-x-auto rounded-xl bg-sunken p-3 font-mono text-xs text-ink">{JSON.stringify(open.metadata, null, 2)}</pre>
        </Drawer>
      )}
    </>
  );
}

interface SecurityData {
  range: { from: string; to: string };
  counts: { failed: number; succeeded: number; denied: number; locked: number; resets: number };
  topFailingIps: { ip: string; failures: number; accounts: number }[];
  staffSessions: { id: string; email: string; role: string; ip: string | null; userAgent: string; createdAt: string; lastSeenAt: string }[];
}

function Security() {
  const def = presetRange('7d');
  const [f, set] = useUrlFilters({ sfrom: def.from, sto: def.to });
  const { data: d, error, reload } = useAsync(() => api.get<SecurityData>(`/api/admin/audit-logs/security${qs({ from: f.sfrom, to: f.sto })}`), [f.sfrom, f.sto]);
  return (
    <>
      <div className="mb-3"><DateRange from={f.sfrom} to={f.sto} onChange={(r) => set({ sfrom: r.from, sto: r.to })} /></div>
      <ErrorBox error={error} onRetry={reload} />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Kpi loading={!d} label="Successful sign-ins" value={d?.counts.succeeded.toLocaleString()} />
        <Kpi loading={!d} label="Failed sign-ins" value={d?.counts.failed.toLocaleString()} tone={d && d.counts.failed > 20 ? 'warn' : 'default'} sub="Wrong password, unknown email or locked" />
        <Kpi loading={!d} label="Accounts locked" value={d?.counts.locked.toLocaleString()} tone={d?.counts.locked ? 'warn' : 'default'} />
        <Kpi loading={!d} label="Blocked access" value={d?.counts.denied.toLocaleString()} tone={d?.counts.denied ? 'bad' : 'default'} sub="Students on admin URLs, missing permissions" />
        <Kpi loading={!d} label="Reset requests" value={d?.counts.resets.toLocaleString()} />
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <Card title="Addresses with the most failed sign-ins" pad={false}>
          <DataTable label="Failing IP addresses" rows={d?.topFailingIps} rowKey={(r) => r.ip} minWidth={360}
            empty={<EmptyState title="No failed sign-ins in this period" />}
            columns={[
              { key: 'ip', header: 'IP address', cell: (r) => <span className="num">{r.ip}</span> },
              { key: 'f', header: 'Failures', className: 'text-right', cell: (r) => <span className="num">{r.failures}</span> },
              { key: 'a', header: 'Accounts tried', className: 'text-right', cell: (r) => <span className={`num ${r.accounts > 3 ? 'font-semibold text-overspend' : ''}`}>{r.accounts}</span> },
            ]} />
        </Card>
        <Card title="Staff signed in now" pad={false}>
          <DataTable label="Staff sessions" rows={d?.staffSessions} rowKey={(s) => s.id} minWidth={480}
            columns={[
              { key: 'e', header: 'Staff', cell: (s) => <div><p>{s.email}</p><p className="text-xs text-ink-faint">{s.role.replace('_', ' ')}</p></div> },
              { key: 'ip', header: 'IP', cell: (s) => <span className="num text-xs">{s.ip ?? '—'}</span> },
              { key: 'l', header: 'Last active', cell: (s) => <span className="text-xs text-ink-soft">{dateTime(s.lastSeenAt)}</span> },
            ]} />
          <p className="border-t border-line px-4 py-3 text-xs text-ink-faint">To end someone's sessions, use Administrators → Sign out.</p>
        </Card>
      </div>
    </>
  );
}
