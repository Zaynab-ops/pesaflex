import { useNavigate } from 'react-router-dom';
import type { StaffUserRow } from '@shared/admin';
import type { Paged } from '@shared/schemas';
import { api, qs } from '../../lib/api';
import { date, dateTime } from '../../lib/format';
import { useAsync } from '../../lib/useAsync';
import { Badge, Card, DataTable, EmptyState, ErrorBox, Page, Pagination, SearchBox, Select, useUrlFilters } from '../ui';

export default function Users() {
  const nav = useNavigate();
  const [f, set] = useUrlFilters({ q: '', status: '', flagged: '', sort: 'newest', page: '1' });
  const page = Number(f.page) || 1;
  const { data, error, loading, reload } = useAsync(
    () => api.get<Paged<StaffUserRow>>(`/api/admin/users${qs({ q: f.q || undefined, status: f.status || undefined, flagged: f.flagged || undefined, sort: f.sort, page, pageSize: 25 })}`),
    [f.q, f.status, f.flagged, f.sort, page]);

  return (
    <Page eyebrow="Operations" title="Users" description="Student accounts. Open a profile to see activity, sign-ins and transactions, or to suspend, reactivate or flag an account.">
      <ErrorBox error={error} onRetry={reload} />
      <Card pad={false}>
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-4">
          <SearchBox label="Search users" placeholder="Name, email, phone or user ID" value={f.q} onChange={(q) => set({ q })} />
          <Select label="Status" value={f.status} onChange={(status) => set({ status })} options={[{ value: '', label: 'Any status' }, { value: 'active', label: 'Active' }, { value: 'suspended', label: 'Suspended' }]} />
          <Select label="Flag" value={f.flagged} onChange={(flagged) => set({ flagged })} options={[{ value: '', label: 'Flagged or not' }, { value: 'true', label: 'Flagged only' }, { value: 'false', label: 'Not flagged' }]} />
          <Select label="Sort" value={f.sort} onChange={(sort) => set({ sort })} options={[{ value: 'newest', label: 'Newest first' }, { value: 'oldest', label: 'Oldest first' }, { value: 'name', label: 'Name A–Z' }, { value: 'last_active', label: 'Recently active' }]} />
        </div>
        <DataTable label="Students" rows={data?.items} loading={loading} rowKey={(u) => u.id} onRowClick={(u) => nav(`/admin/users/${u.id}`)} minWidth={820}
          empty={<EmptyState title="No students match">Try a different name, phone number or filter.</EmptyState>}
          columns={[
            { key: 'name', header: 'Student', cell: (u) => (
              <div className="min-w-0">
                <p className="truncate font-semibold text-ink">{u.fullName}</p>
                <p className="truncate text-xs text-ink-soft">{u.email}</p>
              </div>
            ) },
            { key: 'phone', header: 'Phone', cell: (u) => <span className="num text-xs text-ink-soft">{u.phone ?? '—'}</span>, hideBelow: 'md' },
            { key: 'uni', header: 'University', cell: (u) => <span className="text-ink-soft">{u.university ?? '—'}</span>, hideBelow: 'lg' },
            { key: 'status', header: 'Status', cell: (u) => (
              <div className="flex flex-wrap gap-1">
                <Badge tone={u.status === 'active' ? 'green' : 'red'}>{u.status === 'active' ? 'Active' : 'Suspended'}</Badge>
                {u.flaggedAt && <Badge tone="amber">Flagged</Badge>}
              </div>
            ) },
            { key: 'seen', header: 'Last active', cell: (u) => <span className="text-xs text-ink-soft">{dateTime(u.lastActiveAt)}</span>, hideBelow: 'md' },
            { key: 'joined', header: 'Registered', cell: (u) => <span className="text-xs text-ink-soft">{date(u.createdAt)}</span> },
          ]} />
        {data && <Pagination page={page} pageSize={data.pageSize} total={data.total} onPage={(p) => set({ page: String(p) }, false)} />}
      </Card>
    </Page>
  );
}
