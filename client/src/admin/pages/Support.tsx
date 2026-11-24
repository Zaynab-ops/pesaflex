import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  TICKET_PRIORITIES, TICKET_STATUSES, TICKET_STATUS_LABELS,
  type TicketCounts, type TicketDetail, type TicketPriority, type TicketRow, type TicketStatus,
} from '@shared/admin';
import { TICKET_CATEGORIES, TICKET_CATEGORY_LABELS, type Paged, type TicketCategory } from '@shared/schemas';
import { api, ApiError, qs } from '../../lib/api';
import { dateTime } from '../../lib/format';
import { useAsync } from '../../lib/useAsync';
import { useAdmin } from '../session';
import { Badge, Card, EmptyState, ErrorBox, Page, Pagination, PriorityBadge, SearchBox, Select, Tabs, TicketStatusBadge, useToast, useUrlFilters } from '../ui';

const ago = (iso: string) => {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  return m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};

export default function Support() {
  const { id } = useParams<{ id?: string }>();
  const nav = useNavigate();
  const [f, set] = useUrlFilters({ view: 'unresolved', q: '', category: '', page: '1' });
  const page = Number(f.page) || 1;
  const query = {
    q: f.q || undefined, category: f.category || undefined, page, pageSize: 20,
    ...(f.view === 'mine' ? { assigned: 'me', status: 'unresolved' } : f.view === 'unassigned' ? { assigned: 'none', status: 'unresolved' }
      : f.view === 'unresolved' ? { status: 'unresolved' } : f.view === 'all' ? {} : { status: f.view }),
  };
  const list = useAsync(() => api.get<Paged<TicketRow> & { counts: TicketCounts }>(`/api/admin/support/tickets${qs(query)}`), [f.view, f.q, f.category, page]);
  const c = list.data?.counts;
  const keep = `?${new URLSearchParams(Object.entries(f).filter(([k, v]) => v && !(k === 'view' && v === 'unresolved') && !(k === 'page' && v === '1'))).toString()}`;

  return (
    <Page eyebrow="Operations" title="Support" description="Requests students send from Help in the app. Replies are emailed to the student; internal notes are never shown to them.">
      <ErrorBox error={list.error} onRetry={list.reload} />
      <div className={`grid gap-4 ${id ? 'xl:grid-cols-[minmax(0,420px)_minmax(0,1fr)]' : ''}`}>
        <Card pad={false} className={id ? 'hidden xl:block' : ''}>
          <div className="px-4">
            <Tabs label="Ticket views" value={f.view} onChange={(view) => set({ view })} items={[
              { value: 'unresolved', label: 'Open', count: c ? c.open + c.in_progress + c.waiting_on_student : undefined },
              { value: 'mine', label: 'Mine', count: c?.mine },
              { value: 'unassigned', label: 'Unassigned', count: c?.unassigned },
              { value: 'resolved', label: 'Resolved', count: c?.resolved },
              { value: 'all', label: 'All' },
            ]} />
          </div>
          <div className="flex flex-wrap gap-2 border-b border-line p-3">
            <SearchBox label="Search tickets" placeholder="Reference, subject or student" value={f.q} onChange={(q) => set({ q })} />
            <Select label="Category" value={f.category} onChange={(category) => set({ category })}
              options={[{ value: '', label: 'All categories' }, ...TICKET_CATEGORIES.map((k) => ({ value: k, label: TICKET_CATEGORY_LABELS[k] }))]} />
          </div>
          <ul className="divide-y divide-line">
            {list.data?.items.map((t) => (
              <li key={t.id}>
                <Link to={`/admin/support/${t.id}${keep === '?' ? '' : keep}`}
                  className={`block px-4 py-3 transition-colors hover:bg-mint/60 ${t.id === id ? 'bg-mint' : ''}`}>
                  <div className="flex items-center gap-2">
                    <span className="num text-[11px] text-ink-faint">{t.reference}</span>
                    {t.lastMessageFromStaff === false && t.status !== 'closed' && t.status !== 'resolved' && <span className="h-2 w-2 rounded-full bg-coin" title="Student is waiting for a reply" />}
                    <span className="ml-auto text-[11px] text-ink-faint">{ago(t.updatedAt)}</span>
                  </div>
                  <p className="mt-0.5 truncate font-semibold text-ink">{t.subject}</p>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-ink-soft">
                    <span className="truncate">{t.userName}</span>·<TicketStatusBadge status={t.status} />
                    {t.priority !== 'normal' && <PriorityBadge priority={t.priority} />}
                    {!t.assignedTo && t.status !== 'resolved' && t.status !== 'closed' && <Badge tone="neutral">Unassigned</Badge>}
                  </div>
                </Link>
              </li>
            ))}
          </ul>
          {list.data && list.data.items.length === 0 && <EmptyState title="No requests here">Nothing waiting in this view.</EmptyState>}
          {list.data && list.data.total > list.data.pageSize && <Pagination page={page} pageSize={list.data.pageSize} total={list.data.total} onPage={(p) => set({ page: String(p) }, false)} />}
        </Card>
        {id && <TicketView id={id} onBack={() => nav(`/admin/support${keep === '?' ? '' : keep}`)} onChanged={list.reload} />}
      </div>
    </Page>
  );
}

function TicketView({ id, onBack, onChanged }: { id: string; onBack: () => void; onChanged: () => void }) {
  const { me, can } = useAdmin();
  const toast = useToast();
  const { data, error, setData } = useAsync(() => api.get<{ ticket: TicketDetail }>(`/api/admin/support/tickets/${id}`), [id]);
  const agents = useAsync(() => api.get<{ agents: { id: string; fullName: string }[] }>('/api/admin/support/agents'), []);
  const [body, setBody] = useState('');
  const [internal, setInternal] = useState(false);
  const [busy, setBusy] = useState(false);
  const t = data?.ticket;
  const canReply = can('support.reply');

  async function update(patch: Partial<{ status: TicketStatus; priority: TicketPriority; category: TicketCategory; assignedTo: string | null }>) {
    try {
      const r = await api.patch<{ ticket: TicketDetail }>(`/api/admin/support/tickets/${id}`, patch);
      setData(r); onChanged(); toast('Request updated');
    } catch (e) { toast(e instanceof ApiError ? e.message : 'Could not update', 'err'); }
  }
  async function reply() {
    if (!body.trim()) return;
    setBusy(true);
    try {
      const r = await api.post<{ ticket: TicketDetail }>(`/api/admin/support/tickets/${id}/messages`, { body: body.trim(), internal });
      setData(r); setBody(''); onChanged(); toast(internal ? 'Note added' : 'Reply sent');
    } catch (e) { toast(e instanceof ApiError ? e.message : 'Could not send', 'err'); }
    finally { setBusy(false); }
  }

  return (
    <Card className="min-w-0">
      <button onClick={onBack} className="mb-3 text-sm font-semibold text-leaf hover:underline xl:hidden">← All requests</button>
      <ErrorBox error={error} />
      {t && (
        <>
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
            <div className="min-w-0">
              <p className="num text-xs text-ink-faint">{t.reference} · opened {dateTime(t.createdAt)}</p>
              <h2 className="mt-1 text-xl font-semibold text-heading">{t.subject}</h2>
              <p className="mt-1 text-sm text-ink-soft">
                From <Link to={`/admin/users/${t.userId}`} className="font-semibold text-leaf hover:underline">{t.userName}</Link> · {t.userEmail}
              </p>
            </div>
            <TicketStatusBadge status={t.status} />
          </div>
          {canReply && (
            <div className="grid grid-cols-2 gap-2 border-b border-line py-3 sm:grid-cols-4">
              <Select label="Status" value={t.status} onChange={(status) => void update({ status })} options={TICKET_STATUSES.map((s) => ({ value: s, label: TICKET_STATUS_LABELS[s] }))} className="!w-full" />
              <Select label="Priority" value={t.priority} onChange={(priority) => void update({ priority })} options={TICKET_PRIORITIES.map((p) => ({ value: p, label: `${p[0]!.toUpperCase()}${p.slice(1)} priority` }))} className="!w-full" />
              <Select label="Category" value={t.category as TicketCategory} onChange={(category) => void update({ category })} options={TICKET_CATEGORIES.map((k) => ({ value: k, label: TICKET_CATEGORY_LABELS[k] }))} className="!w-full" />
              <Select label="Assigned to" value={t.assignedTo ?? ''} className="!w-full"
                onChange={(v) => void update({ assignedTo: v || null })}
                options={[{ value: '', label: 'Unassigned' },
                  ...(agents.data?.agents ?? []).filter((a) => can('support.assign') || a.id === me?.id || a.id === t.assignedTo)
                    .map((a) => ({ value: a.id, label: a.id === me?.id ? `${a.fullName} (me)` : a.fullName }))]} />
            </div>
          )}
          <ol className="space-y-3 py-4">
            {t.thread.map((m) => (
              <li key={m.id} className={`max-w-[92%] rounded-2xl px-4 py-3 text-sm ${m.internal ? 'ml-auto border border-dashed border-coin/60 bg-coin-soft' : m.fromStaff ? 'ml-auto bg-leaf-100' : 'bg-sunken'}`}>
                <p className="mb-1 text-xs font-semibold text-ink-soft">
                  {m.authorName}{m.internal ? ' · internal note' : m.fromStaff ? ' · staff' : ''} <span className="font-normal text-ink-faint">· {dateTime(m.createdAt)}</span>
                </p>
                <p className="whitespace-pre-wrap break-words text-ink">{m.body}</p>
              </li>
            ))}
          </ol>
          {canReply && t.status !== 'closed' && (
            <form onSubmit={(e) => { e.preventDefault(); void reply(); }} className="border-t border-line pt-4">
              <label htmlFor="reply" className="sr-only">{internal ? 'Internal note' : 'Reply to student'}</label>
              <textarea id="reply" rows={4} maxLength={4000} className={`field ${internal ? '!bg-coin-soft' : ''}`} value={body} onChange={(e) => setBody(e.target.value)}
                placeholder={internal ? 'Note for other staff. The student never sees this.' : 'Write a reply. The student gets an email and sees it in the app.'} />
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-sm text-ink-soft">
                  <input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} className="h-4 w-4 accent-[#E3A82B]" /> Internal note
                </label>
                <button className="btn-primary" disabled={busy || !body.trim()}>{busy ? 'Sending…' : internal ? 'Add note' : 'Send reply'}</button>
              </div>
            </form>
          )}
          {t.status === 'closed' && <p className="rounded-xl bg-sunken px-4 py-3 text-sm text-ink-soft">This request is closed. Change the status to reply again.</p>}
        </>
      )}
    </Card>
  );
}
