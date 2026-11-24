import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { NOTIFICATION_KIND_LABELS, type NotificationPrefs, type NotificationRow } from '@shared/admin';
import type { Paged } from '@shared/schemas';
import { api, ApiError } from '../../lib/api';
import { dateTime } from '../../lib/format';
import { useAsync } from '../../lib/useAsync';
import { Badge, Card, EmptyState, ErrorBox, Page, Pagination, Tabs, useToast } from '../ui';

const SEVERITY = { info: 'neutral', warning: 'amber', critical: 'red' } as const;
const changed = () => window.dispatchEvent(new Event('pesaflex:notifications-changed'));

function targetLink(n: NotificationRow) {
  if (!n.targetId) return null;
  if (n.targetType === 'user') return `/admin/users/${n.targetId}`;
  if (n.targetType === 'ticket') return `/admin/support/${n.targetId}`;
  if (n.targetType === 'transaction') return `/admin/transactions?q=${n.targetId}`;
  return null;
}

export default function Notifications() {
  const toast = useToast();
  const [tab, setTab] = useState<'unread' | 'all' | 'prefs'>('unread');
  const [page, setPage] = useState(1);
  const list = useAsync(() => (tab === 'prefs' ? Promise.resolve(null)
    : api.get<Paged<NotificationRow>>(`/api/admin/notifications?unread=${tab === 'unread'}&page=${page}&pageSize=25`)), [tab, page]);

  async function read(n: NotificationRow) {
    if (n.read) return;
    await api.post(`/api/admin/notifications/${n.id}/read`).catch(() => {});
    changed();
  }
  async function readAll() {
    try { await api.post('/api/admin/notifications/read-all'); changed(); list.reload(); toast('All marked as read'); }
    catch (e) { toast(e instanceof ApiError ? e.message : 'Could not update', 'err'); }
  }

  return (
    <Page eyebrow="Platform" title="Notifications" description="New registrations, suspicious activity, system errors, support requests and important staff actions."
      actions={tab !== 'prefs' && <button className="btn-ghost" onClick={() => void readAll()}>Mark all as read</button>}>
      <ErrorBox error={list.error} onRetry={list.reload} />
      <Card pad={false}>
        <div className="px-4 sm:px-5">
          <Tabs label="Notification views" value={tab} onChange={(t) => { setTab(t); setPage(1); }} items={[
            { value: 'unread', label: 'Unread' }, { value: 'all', label: 'All' }, { value: 'prefs', label: 'Preferences' },
          ]} />
        </div>
        {tab === 'prefs' ? <Preferences /> : (
          <>
            <ul className="divide-y divide-line">
              {list.data?.items.map((n) => {
                const to = targetLink(n);
                const inner = (
                  <div className="flex gap-3">
                    <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${n.read ? 'bg-transparent' : n.severity === 'critical' ? 'bg-overspend' : 'bg-coin'}`} />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className={`font-semibold ${n.read ? 'text-ink-soft' : 'text-ink'}`}>{n.title}</p>
                        {n.severity !== 'info' && <Badge tone={SEVERITY[n.severity]}>{n.severity}</Badge>}
                      </div>
                      {n.body && <p className="mt-0.5 break-words text-sm text-ink-soft">{n.body}</p>}
                      <p className="mt-1 text-xs text-ink-faint">{NOTIFICATION_KIND_LABELS[n.kind]} · {dateTime(n.createdAt)}</p>
                    </div>
                  </div>
                );
                return (
                  <li key={n.id} className="px-4 py-3 hover:bg-mint/50 sm:px-5">
                    {to ? <Link to={to} onClick={() => void read(n)} className="block">{inner}</Link>
                      : <button className="block w-full text-left" onClick={() => void read(n).then(list.reload)}>{inner}</button>}
                  </li>
                );
              })}
            </ul>
            {list.data && list.data.items.length === 0 && <EmptyState title={tab === 'unread' ? 'You are all caught up' : 'No notifications yet'} />}
            {list.data && list.data.total > list.data.pageSize && <Pagination page={page} pageSize={list.data.pageSize} total={list.data.total} onPage={setPage} />}
          </>
        )}
      </Card>
    </Page>
  );
}

function Preferences() {
  const toast = useToast();
  const { data, error } = useAsync(() => api.get<NotificationPrefs>('/api/admin/notifications/preferences'), []);
  const [prefs, setPrefs] = useState<NotificationPrefs['prefs']>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (data) setPrefs(data.prefs); }, [data]);
  async function save() {
    setBusy(true);
    try { await api.put('/api/admin/notifications/preferences', { prefs }); changed(); toast('Preferences saved'); }
    catch (e) { toast(e instanceof ApiError ? e.message : 'Could not save', 'err'); }
    finally { setBusy(false); }
  }
  return (
    <div className="p-4 sm:p-5">
      <ErrorBox error={error} />
      {data && !data.emailConfigured && (
        <p className="mb-4 rounded-xl border border-coin/40 bg-coin-soft px-4 py-3 text-sm text-coin-ink">
          Email delivery is not set up on this server (SMTP_URL), so email choices are saved but nothing is sent until it is.
        </p>
      )}
      <table className="w-full max-w-xl text-sm">
        <thead><tr className="eyebrow"><th className="py-2 text-left font-normal">Event</th><th className="py-2 font-normal">In the portal</th><th className="py-2 font-normal">Email</th></tr></thead>
        <tbody className="divide-y divide-line">
          {prefs.map((p, i) => (
            <tr key={p.kind}>
              <td className="py-3 pr-4">{NOTIFICATION_KIND_LABELS[p.kind]}</td>
              {(['inApp', 'email'] as const).map((k) => (
                <td key={k} className="py-3 text-center">
                  <input type="checkbox" className="h-4 w-4 accent-[#1F7A55]" aria-label={`${NOTIFICATION_KIND_LABELS[p.kind]}: ${k === 'inApp' ? 'in the portal' : 'email'}`}
                    checked={p[k]} onChange={(e) => setPrefs((ps) => ps.map((x, j) => (j === i ? { ...x, [k]: e.target.checked } : x)))} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-3 max-w-xl text-xs text-ink-faint">Security alerts and system errors only reach staff whose role can act on them.</p>
      <button className="btn-primary mt-4" onClick={() => void save()} disabled={busy || !prefs.length}>{busy ? 'Saving…' : 'Save preferences'}</button>
    </div>
  );
}
