import { useEffect, useMemo, useState } from 'react';
import { allocationsInput, type PlanCategory } from '@shared/schemas';
import { api, ApiError } from '../../lib/api';
import { kes, toCents } from '../../lib/format';

/**
 * Allocate the month's money across categories. Each row shows the amount set aside
 * and how much of it is already spent. Saving validates with the same Zod schema the API uses.
 */
export function PlanEditor({ month, categories, onSaved }: { month: string; categories: PlanCategory[]; onSaved: () => void }) {
  const initial = useMemo(
    () => Object.fromEntries(categories.map((c) => [c.id, c.budgetedCents ? String(c.budgetedCents / 100) : ''])),
    [categories],
  );
  const [values, setValues] = useState<Record<string, string>>(initial);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  useEffect(() => { setValues(initial); setMsg(null); }, [initial]);

  const parsed = categories.map((c) => ({ c, cents: values[c.id]?.trim() ? toCents(values[c.id]!) : 0 }));
  const invalid = parsed.filter((p) => p.cents === null).map((p) => p.c.id);
  const total = parsed.reduce((s, p) => s + (p.cents ?? 0), 0);
  const dirty = categories.some((c) => (values[c.id] ?? '') !== (initial[c.id] ?? ''));

  async function save() {
    setMsg(null);
    const body = { allocations: parsed.map((p) => ({ categoryId: p.c.id, amountCents: p.cents ?? -1 })) };
    const check = allocationsInput.safeParse(body);
    if (!check.success || invalid.length) {
      setMsg({ kind: 'err', text: 'Check the highlighted amounts. Use numbers only, like 2500 or 2,500.' });
      return;
    }
    setSaving(true);
    try {
      await api.put(`/api/student/plan/${month}/allocations`, check.data);
      setMsg({ kind: 'ok', text: 'Plan saved' });
      onSaved();
    } catch (e) {
      setMsg({ kind: 'err', text: e instanceof ApiError ? e.message : 'Could not save the plan' });
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <ul className="divide-y divide-line">
        {parsed.map(({ c, cents }) => {
          const budget = cents ?? 0;
          const ratio = budget > 0 ? c.actualCents / budget : c.actualCents > 0 ? 1.01 : 0;
          const over = budget > 0 ? c.actualCents > budget : c.actualCents > 0;
          const bad = invalid.includes(c.id);
          return (
            <li key={c.id} className="grid grid-cols-[minmax(0,1fr)_112px] items-center gap-x-3 py-3 sm:grid-cols-[minmax(0,1fr)_140px] sm:gap-x-4">
              <div className="min-w-0">
                <label htmlFor={`a-${c.id}`} className="block truncate font-semibold">{c.name}</label>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-mint" aria-hidden="true">
                  <div className={`h-full rounded-full ${over ? 'bg-overspend' : 'bg-leaf'}`} style={{ width: `${Math.min(ratio, 1) * 100}%` }} />
                </div>
                <p className={`mt-1 text-xs ${over ? 'text-overspend' : 'text-ink-soft'}`}>
                  <span className="num">{kes(c.actualCents)}</span> spent ·{' '}
                  {over ? <>over by <span className="num">{kes(c.actualCents - budget)}</span></> : <><span className="num">{kes(budget - c.actualCents)}</span> left</>}
                </p>
              </div>
              <div className="relative">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-mono text-xs text-ink-faint">KSh</span>
                <input id={`a-${c.id}`} inputMode="decimal" autoComplete="off" placeholder="0"
                  className={`field num pl-10 text-right ${bad ? '!border-overspend ring-2 ring-overspend-soft' : ''}`}
                  aria-invalid={bad}
                  value={values[c.id] ?? ''} onChange={(e) => setValues((v) => ({ ...v, [c.id]: e.target.value }))} />
              </div>
            </li>
          );
        })}
      </ul>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
        <p className="text-sm text-ink-soft">Total planned <span className="num ml-1 text-base font-medium text-ink">{kes(total)}</span></p>
        <div className="flex items-center gap-3">
          {msg && <p role="status" className={`text-sm ${msg.kind === 'ok' ? 'text-leaf' : 'text-overspend'}`}>{msg.text}</p>}
          <button type="submit" className="btn-primary" disabled={saving || !dirty}>{saving ? 'Saving…' : 'Save plan'}</button>
        </div>
      </div>
    </form>
  );
}
