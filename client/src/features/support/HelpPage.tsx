import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { newTicketInput, TICKET_CATEGORIES, TICKET_CATEGORY_LABELS, type StudentTicket, type TicketCategory } from '@shared/schemas';
import { api, ApiError } from '../../lib/api';
import { dateTime } from '../../lib/format';
import { usePlatformStatus } from '../../lib/status';
import { useAsync } from '../../lib/useAsync';
import { ErrorNote, PageHeader, Section, Skeleton } from '../../components/ui';

const STATUS: Record<string, { label: string; cls: string }> = {
  open: { label: 'Waiting for support', cls: 'bg-coin-soft text-[#8A5E08]' },
  in_progress: { label: 'Being looked at', cls: 'bg-mint text-leaf' },
  waiting_on_student: { label: 'Support replied', cls: 'bg-leaf text-white' },
  resolved: { label: 'Resolved', cls: 'bg-[#EEF2EF] text-ink-soft' },
  closed: { label: 'Closed', cls: 'bg-[#EEF2EF] text-ink-soft' },
};

/** Help: ask PesaFlex support a question and follow the replies. */
export function HelpPage({ embedded = false }: { embedded?: boolean } = {}) {
  const { id } = useParams<{ id?: string }>();
  const status = usePlatformStatus();
  const list = useAsync(() => api.get<{ tickets: StudentTicket[] }>('/api/student/support/tickets'), []);
  return (
    <>
      {!embedded && <PageHeader eyebrow="Help" title={id ? 'Your request' : 'How can we help?'} />}
      {id ? <Thread id={id} onChanged={list.reload} /> : (
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <Section title="Ask a question">
            <NewRequest onCreated={list.reload} />
            <p className="mt-4 text-xs text-ink-soft">Or email <a className="font-semibold text-leaf underline" href={`mailto:${status.supportEmail}`}>{status.supportEmail}</a>. We reply here and by email.</p>
          </Section>
          <Section title="Your requests">
            <ErrorNote error={list.error} onRetry={list.reload} />
            {!list.data ? <Skeleton className="h-40" /> : list.data.tickets.length === 0 ? (
              <p className="py-6 text-center text-sm text-ink-soft">You have not asked anything yet.</p>
            ) : (
              <ul className="divide-y divide-line">
                {list.data.tickets.map((t) => (
                  <li key={t.id}>
                    <Link to={`/help/${t.id}`} className="flex items-center justify-between gap-3 py-3 hover:bg-mint/40">
                      <div className="min-w-0">
                        <p className="truncate font-semibold">{t.subject}</p>
                        <p className="text-xs text-ink-soft"><span className="num">{t.reference}</span> · updated {dateTime(t.updatedAt)}</p>
                      </div>
                      <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${STATUS[t.status]?.cls}`}>{STATUS[t.status]?.label}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </div>
      )}
    </>
  );
}

function NewRequest({ onCreated }: { onCreated: () => void }) {
  const nav = useNavigate();
  const [subject, setSubject] = useState('');
  const [category, setCategory] = useState<TicketCategory>('budgeting');
  const [body, setBody] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit() {
    setErr(null);
    const check = newTicketInput.safeParse({ subject, category, body });
    if (!check.success) { setErr(check.error.issues[0]?.path[0] === 'subject' ? 'Give your question a short title (at least 5 characters).' : 'Describe the problem in at least 10 characters.'); return; }
    setBusy(true);
    try {
      const r = await api.post<{ id: string }>('/api/student/support/tickets', check.data);
      onCreated(); nav(`/help/${r.id}`);
    } catch (e) { setErr(e instanceof ApiError ? e.message : 'Could not send'); setBusy(false); }
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); void submit(); }} className="space-y-3" noValidate>
      <div><label htmlFor="h-cat" className="text-sm font-semibold">Topic</label>
        <select id="h-cat" className="field mt-1" value={category} onChange={(e) => setCategory(e.target.value as TicketCategory)}>
          {TICKET_CATEGORIES.map((c) => <option key={c} value={c}>{TICKET_CATEGORY_LABELS[c]}</option>)}
        </select></div>
      <div><label htmlFor="h-sub" className="text-sm font-semibold">Title</label>
        <input id="h-sub" className="field mt-1" value={subject} maxLength={120} onChange={(e) => setSubject(e.target.value)} placeholder="e.g. My M-Pesa import saved the wrong amount" /></div>
      <div><label htmlFor="h-body" className="text-sm font-semibold">What happened?</label>
        <textarea id="h-body" rows={5} className="field mt-1" value={body} maxLength={4000} onChange={(e) => setBody(e.target.value)} placeholder="Tell us what you did and what you expected. Never share your PIN or password." /></div>
      {err && <p role="alert" className="text-sm text-overspend">{err}</p>}
      <button className="btn-primary" disabled={busy}>{busy ? 'Sending…' : 'Send to support'}</button>
    </form>
  );
}

function Thread({ id, onChanged }: { id: string; onChanged: () => void }) {
  const { data, error, reload } = useAsync(() => api.get<{ ticket: StudentTicket }>(`/api/student/support/tickets/${id}`), [id]);
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const t = data?.ticket;
  async function send() {
    if (!reply.trim()) return;
    setBusy(true); setErr(null);
    try { await api.post(`/api/student/support/tickets/${id}/messages`, { body: reply.trim() }); setReply(''); reload(); onChanged(); }
    catch (e) { setErr(e instanceof ApiError ? e.message : 'Could not send'); }
    finally { setBusy(false); }
  }
  return (
    <Section title={t?.subject ?? '…'} aside={<Link to="/help" className="text-sm font-semibold text-leaf hover:underline">All requests</Link>}>
      <ErrorNote error={error} onRetry={reload} />
      {t && (
        <>
          <p className="mb-4 text-xs text-ink-soft"><span className="num">{t.reference}</span> · {TICKET_CATEGORY_LABELS[t.category]} · <span className={`rounded-full px-2 py-0.5 font-semibold ${STATUS[t.status]?.cls}`}>{STATUS[t.status]?.label}</span></p>
          <ol className="space-y-3">
            {t.messages?.map((m) => (
              <li key={m.id} className={`max-w-[90%] rounded-2xl px-4 py-3 text-sm ${m.fromStaff ? 'bg-mint' : 'ml-auto bg-[#EEF2EF]'}`}>
                <p className="mb-1 text-xs font-semibold text-ink-soft">{m.fromStaff ? 'PesaFlex Support' : 'You'} · <span className="font-normal">{dateTime(m.createdAt)}</span></p>
                <p className="whitespace-pre-wrap break-words">{m.body}</p>
              </li>
            ))}
          </ol>
          {t.status !== 'closed' ? (
            <form onSubmit={(e) => { e.preventDefault(); void send(); }} className="mt-5 border-t border-line pt-4">
              <label htmlFor="h-reply" className="text-sm font-semibold">Reply</label>
              <textarea id="h-reply" rows={3} className="field mt-1" value={reply} maxLength={4000} onChange={(e) => setReply(e.target.value)} />
              {err && <p role="alert" className="mt-2 text-sm text-overspend">{err}</p>}
              <button className="btn-primary mt-2" disabled={busy || !reply.trim()}>{busy ? 'Sending…' : 'Send reply'}</button>
            </form>
          ) : <p className="mt-5 rounded-xl bg-[#EEF2EF] px-4 py-3 text-sm text-ink-soft">This request is closed. Ask a new question if you still need help.</p>}
        </>
      )}
    </Section>
  );
}
