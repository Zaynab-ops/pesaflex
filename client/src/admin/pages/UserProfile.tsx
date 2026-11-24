import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { ActivityEntry, StaffTransactionRow, StaffUserProfile } from '@shared/admin';
import type { Paged } from '@shared/schemas';
import { api } from '../../lib/api';
import { date, dateTime, kes } from '../../lib/format';
import { useAsync } from '../../lib/useAsync';
import { useAdmin } from '../session';
import {
  Badge, Card, ConfirmAction, DataTable, EmptyState, ErrorBox, Field, Page, Pagination, Ref, Tabs, TxnStatusBadge, useToast,
} from '../ui';

const ACTION_LABELS: Record<string, string> = {
  'auth.login': 'Signed in', 'auth.login_failed': 'Failed sign-in', 'auth.logout': 'Signed out', 'auth.register': 'Registered',
  'auth.password_reset_requested': 'Asked for a password reset', 'auth.password_reset': 'Reset password',
  'user.view': 'Profile opened by staff', 'user.suspend': 'Suspended', 'user.reactivate': 'Reactivated', 'user.flag': 'Flagged',
  'user.unflag': 'Flag cleared', 'user.sessions_revoke': 'Signed out everywhere by staff', 'security.forbidden': 'Tried to open the admin API',
};

type Action = 'suspend' | 'reactivate' | 'flag' | 'unflag' | 'signout';

export default function UserProfile() {
  const { id } = useParams<{ id: string }>();
  const { can } = useAdmin();
  const toast = useToast();
  const [tab, setTab] = useState<'activity' | 'transactions'>('activity');
  const [txPage, setTxPage] = useState(1);
  const [action, setAction] = useState<Action | null>(null);
  const profile = useAsync(() => api.get<{ user: StaffUserProfile }>(`/api/admin/users/${id}`), [id]);
  const activity = useAsync(() => api.get<{ items: ActivityEntry[] }>(`/api/admin/users/${id}/activity`), [id]);
  const canTx = can('transactions.view');
  const txns = useAsync(() => (canTx && tab === 'transactions'
    ? api.get<Paged<StaffTransactionRow>>(`/api/admin/users/${id}/transactions?page=${txPage}&pageSize=20`)
    : Promise.resolve(null)), [id, tab, txPage, canTx]);
  const u = profile.data?.user;
  const reloadAll = () => { profile.reload(); activity.reload(); };

  const run: Record<Action, { title: string; label: string; danger?: boolean; desc: string; call: (reason: string) => Promise<unknown>; done: string }> = {
    suspend: { title: 'Suspend this account?', label: 'Suspend account', danger: true, desc: 'They are signed out on every device straight away and cannot sign in until reactivated. Their records are kept.',
      call: (reason) => api.patch(`/api/admin/users/${id}/status`, { status: 'suspended', reason }), done: 'Account suspended' },
    reactivate: { title: 'Reactivate this account?', label: 'Reactivate account', desc: 'They can sign in again. Any lockout from failed sign-ins is cleared.',
      call: (reason) => api.patch(`/api/admin/users/${id}/status`, { status: 'active', reason }), done: 'Account reactivated' },
    flag: { title: 'Flag for investigation?', label: 'Flag account', desc: 'The account stays usable, is marked for review across the portal and raises an alert for other staff.',
      call: (reason) => api.post(`/api/admin/users/${id}/flag`, { reason }), done: 'Account flagged' },
    unflag: { title: 'Clear the flag?', label: 'Clear flag', desc: 'Record what the investigation found.',
      call: (reason) => api.post(`/api/admin/users/${id}/unflag`, { reason }), done: 'Flag cleared' },
    signout: { title: 'Sign out of every device?', label: 'Sign out everywhere', desc: 'Ends all their sessions, for example after a lost phone. They can sign in again.',
      call: (reason) => api.post(`/api/admin/users/${id}/sessions/revoke`, { reason }), done: 'Signed out of all devices' },
  };

  return (
    <Page eyebrow={<Link to="/admin/users" className="hover:underline">← Users</Link>} title={u?.fullName ?? 'Student'}
      actions={u && can('users.manage') && (
        <>
          {u.status === 'active'
            ? <button className="btn-danger" onClick={() => setAction('suspend')}>Suspend</button>
            : <button className="btn-primary" onClick={() => setAction('reactivate')}>Reactivate</button>}
          {u.flaggedAt ? <button className="btn-ghost" onClick={() => setAction('unflag')}>Clear flag</button> : <button className="btn-ghost" onClick={() => setAction('flag')}>Flag</button>}
          <button className="btn-ghost" onClick={() => setAction('signout')} disabled={u.activeSessions === 0}>Sign out everywhere</button>
        </>
      )}>
      <ErrorBox error={profile.error} onRetry={profile.reload} />
      {u && (
        <div className="grid gap-4 xl:grid-cols-[360px_minmax(0,1fr)]">
          <div className="space-y-4">
            <Card title="Account">
              <div className="mb-3 flex flex-wrap gap-1.5">
                <Badge tone={u.status === 'active' ? 'green' : 'red'}>{u.status === 'active' ? 'Active' : 'Suspended'}</Badge>
                {u.flaggedAt && <Badge tone="amber">Flagged</Badge>}
                {u.lockedUntil && new Date(u.lockedUntil) > new Date() && <Badge tone="red">Locked until {dateTime(u.lockedUntil)}</Badge>}
              </div>
              {u.flaggedAt && (
                <p className="mb-3 rounded-xl bg-coin-soft px-3 py-2 text-sm text-coin-ink">
                  <span className="font-semibold">Flag:</span> {u.flagReason}<br />
                  <span className="text-xs">{dateTime(u.flaggedAt)}{u.flaggedBy ? ` · ${u.flaggedBy}` : ' · automatic'}</span>
                </p>
              )}
              <dl>
                <Field label="User ID"><Ref value={u.id} short /></Field>
                <Field label="Email">{u.email}</Field>
                <Field label="Phone" hint={!can('users.contact') && u.phone ? 'Masked for your role' : undefined}><span className="num">{u.phone ?? '—'}</span></Field>
                <Field label="University">{u.university ?? '—'}</Field>
                <Field label="Registered">{date(u.createdAt)}</Field>
                <Field label="Last sign-in">{dateTime(u.lastLoginAt)}</Field>
                <Field label="Active sessions"><span className="num">{u.activeSessions}</span></Field>
                <Field label="Failed sign-ins in a row"><span className="num">{u.failedLogins}</span></Field>
              </dl>
            </Card>
            <Card title="Usage">
              <dl>
                <Field label="Transactions recorded"><span className="num">{u.stats.transactions.toLocaleString()}</span></Field>
                <Field label="Reversed by staff"><span className="num">{u.stats.reversed}</span></Field>
                <Field label="Last transaction">{dateTime(u.stats.lastTransactionAt)}</Field>
                <Field label="Days active (30 days)"><span className="num">{u.stats.daysActive30d}</span></Field>
                <Field label="Open support requests"><span className="num">{u.stats.openTickets}</span></Field>
              </dl>
            </Card>
          </div>
          <Card pad={false}>
            <div className="px-4 sm:px-5">
              <Tabs label="Profile sections" value={tab} onChange={setTab} items={[
                { value: 'activity', label: 'Activity log' },
                ...(canTx ? [{ value: 'transactions' as const, label: 'Transactions', count: u.stats.transactions }] : []),
              ]} />
            </div>
            {tab === 'activity' && (
              <DataTable label="Account activity" rows={activity.data?.items} loading={activity.loading} rowKey={(a) => String(a.id)} minWidth={560}
                empty={<EmptyState title="No activity recorded yet" />}
                columns={[
                  { key: 'when', header: 'When', cell: (a) => <span className="num whitespace-nowrap text-xs text-ink-soft">{dateTime(a.createdAt)}</span> },
                  { key: 'what', header: 'Event', cell: (a) => (
                    <div>
                      <span className={a.result === 'success' ? 'text-ink' : 'font-semibold text-overspend'}>{ACTION_LABELS[a.action] ?? a.action}</span>
                      {typeof a.metadata.reason === 'string' && <p className="text-xs text-ink-soft">{String(a.metadata.reason).replace(/_/g, ' ')}</p>}
                    </div>
                  ) },
                  { key: 'by', header: 'By', cell: (a) => <span className="text-xs text-ink-soft">{a.actorEmail === u.email ? 'Student' : a.actorEmail ?? '—'}</span> },
                  { key: 'ip', header: 'IP', cell: (a) => <span className="num text-xs text-ink-faint">{a.ip ?? '—'}</span>, hideBelow: 'md' },
                ]} />
            )}
            {tab === 'transactions' && (
              <>
                <DataTable label="Student transactions" rows={txns.data?.items} loading={txns.loading} rowKey={(t) => t.id} minWidth={640}
                  empty={<EmptyState title="No transactions recorded" />}
                  columns={[
                    { key: 'ref', header: 'Reference', cell: (t) => <Link to={`/admin/transactions?q=${t.reference}`} onClick={(e) => e.stopPropagation()}><Ref value={t.reference} /></Link> },
                    { key: 'date', header: 'Date', cell: (t) => <span className="text-xs text-ink-soft">{dateTime(t.occurredAt)}</span> },
                    { key: 'cat', header: 'Category', cell: (t) => t.categoryName ?? <span className="text-ink-faint">{t.tag.replace(/_/g, ' ').toLowerCase()}</span> },
                    { key: 'amt', header: 'Amount', className: 'text-right', cell: (t) => <span className={`num ${t.type === 'income' ? 'text-leaf' : ''}`}>{t.type === 'income' ? '+' : '−'}{kes(t.amountCents)}</span> },
                    { key: 'st', header: 'Status', cell: (t) => <TxnStatusBadge status={t.status} /> },
                  ]} />
                {txns.data && <Pagination page={txPage} pageSize={txns.data.pageSize} total={txns.data.total} onPage={setTxPage} />}
              </>
            )}
          </Card>
        </div>
      )}
      {action && (
        <ConfirmAction title={run[action].title} confirmLabel={run[action].label} danger={run[action].danger} description={run[action].desc}
          onClose={() => setAction(null)}
          onConfirm={async (reason) => { await run[action].call(reason); toast(run[action].done); reloadAll(); }} />
      )}
    </Page>
  );
}
