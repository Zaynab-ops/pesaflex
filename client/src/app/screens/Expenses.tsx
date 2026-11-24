import { useEffect, useState } from 'react';
import type { ExpenseRow } from '@shared/planning';
import { ApiError } from '../../lib/api';
import { addDaysIso, ksh, pf, shortDay, todayIso, whole } from '../data';
import { useUnreadAlerts } from '../Shell';
import { Empty, Loading, Notice, Screen } from '../ui';

const PAGE = 30;
const nairobiDay = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Nairobi' }).format(new Date(iso));

/** Everything the student has added, newest first, grouped by day. Recent entries can be removed. */
export default function Expenses() {
  const [items, setItems] = useState<ExpenseRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { refresh } = useUnreadAlerts();

  useEffect(() => {
    setLoading(true);
    pf.entries(page, PAGE)
      .then((r) => { setItems((x) => (page === 1 ? r.items : [...x, ...r.items])); setTotal(r.total); setError(''); })
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load your entries'))
      .finally(() => setLoading(false));
  }, [page]);

  async function remove(id: string) {
    setBusy(true);
    try {
      await pf.removeEntry(id);
      setItems((x) => x.filter((y) => y.id !== id)); setTotal((t) => t - 1); setConfirm(null); refresh();
    } catch (e) { setError(e instanceof ApiError ? e.message : 'Could not remove that entry'); }
    finally { setBusy(false); }
  }

  const oldest = addDaysIso(todayIso(), -30);
  const groups: [string, ExpenseRow[]][] = [];
  for (const x of items) {
    const d = nairobiDay(x.occurredAt);
    const g = groups.at(-1);
    if (g && g[0] === d) g[1].push(x); else groups.push([d, [x]]);
  }

  return (
    <Screen title="Everything added" back="/">
      <Notice>{error}</Notice>
      {loading && !items.length ? <Loading /> : !items.length ? (
        <Empty title="Nothing added yet" body="Use Add whenever money comes in or goes out." />
      ) : (
        <>
          {groups.map(([day, rows]) => (
            <section key={day} className="mb-4">
              <h2 className="mb-1 text-sm font-semibold uppercase tracking-wide text-ink-faint">{day === todayIso() ? 'Today' : shortDay(day)}</h2>
              <ul className="divide-y divide-line border-y border-line">
                {rows.map((x) => {
                  const canRemove = day > oldest && x.source !== 'provider';
                  return (
                    <li key={x.id} className="py-3">
                      <div className="flex items-baseline justify-between gap-3">
                        <div className="min-w-0">
                          <p className="truncate text-[16px]">{x.note || x.category?.name || (x.type === 'income' ? 'Money in' : 'Expense')}</p>
                          <p className="text-xs text-ink-faint">
                            {[x.category?.name && x.note ? x.category.name : null, x.mpesaCode ? `M-Pesa ${x.mpesaCode}` : null,
                              new Date(x.occurredAt).toLocaleTimeString('en-KE', { hour: 'numeric', minute: '2-digit', timeZone: 'Africa/Nairobi' })].filter(Boolean).join(' · ')}
                          </p>
                        </div>
                        <span className={`num shrink-0 font-semibold ${x.type === 'income' ? 'text-leaf' : ''}`}>{x.type === 'income' ? '+' : '−'}{whole(x.amountCents)}</span>
                      </div>
                      {canRemove && (confirm === x.id ? (
                        <div className="mt-2 flex flex-wrap items-center gap-2 text-sm" role="group" aria-label="Confirm removal">
                          <span>Remove {ksh(x.amountCents)}? It is kept in your history as reversed.</span>
                          <button className="btn-danger !min-h-[36px] !px-3 !py-1 text-sm" disabled={busy} onClick={() => void remove(x.id)}>{busy ? 'Removing…' : 'Remove'}</button>
                          <button className="btn-ghost !min-h-[36px] !px-3 !py-1 text-sm" onClick={() => setConfirm(null)}>Keep</button>
                        </div>
                      ) : (
                        <button className="mt-1 text-sm text-ink-soft underline underline-offset-4" onClick={() => setConfirm(x.id)}>Remove</button>
                      ))}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
          {items.length < total && (
            <button className="btn-ghost w-full" disabled={loading} onClick={() => setPage((p) => p + 1)}>{loading ? 'Loading…' : 'Show older'}</button>
          )}
          <p className="mt-4 text-center text-xs text-ink-faint">Entries from the last 30 days can be removed. Older ones stay as they are.</p>
        </>
      )}
    </Screen>
  );
}
