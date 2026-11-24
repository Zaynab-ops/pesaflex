import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { TICKET_STATUS_LABELS, type TicketPriority, type TicketStatus, type TxnStatus } from '@shared/admin';
import { STAFF_ROLE_LABELS, type StaffRole } from '@shared/permissions';

// ---------------------------------------------------------------- layout
export function Page({ eyebrow, title, description, actions, children }: {
  eyebrow?: ReactNode; title: string; description?: ReactNode; actions?: ReactNode; children: ReactNode;
}) {
  useEffect(() => { document.title = `${title} · PesaFlex Admin`; }, [title]);
  return (
    <div className="animate-rise">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          {eyebrow && <p className="eyebrow mb-1.5">{eyebrow}</p>}
          <h1 className="text-[26px] font-bold leading-tight text-heading sm:text-[30px]">{title}</h1>
          {description && <p className="mt-1 max-w-2xl text-sm text-ink-soft">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </header>
      {children}
    </div>
  );
}

export function Card({ title, aside, children, className = '', pad = true }: {
  title?: ReactNode; aside?: ReactNode; children: ReactNode; className?: string; pad?: boolean;
}) {
  return (
    <section className={`card ${pad ? 'p-4 sm:p-5' : 'overflow-hidden'} ${className}`}>
      {(title || aside) && (
        <div className={`mb-4 flex flex-wrap items-center justify-between gap-2 ${pad ? '' : 'px-4 pt-4 sm:px-5'}`}>
          {title && <h2 className="text-[15px] font-semibold text-heading">{title}</h2>}
          {aside}
        </div>
      )}
      {children}
    </section>
  );
}

export function Kpi({ label, value, sub, tone = 'default', loading }: {
  label: string; value: ReactNode; sub?: ReactNode; tone?: 'default' | 'good' | 'warn' | 'bad'; loading?: boolean;
}) {
  const subColor = { default: 'text-ink-soft', good: 'text-leaf', warn: 'text-coin-ink', bad: 'text-overspend' }[tone];
  return (
    <div className="card p-4">
      <p className="eyebrow">{label}</p>
      {loading ? <div className="mt-2 h-7 w-24 animate-pulse rounded bg-mint" /> : <p className="num mt-1.5 text-[22px] font-medium leading-tight text-ink">{value}</p>}
      {sub && !loading && <p className={`mt-1 text-xs ${subColor}`}>{sub}</p>}
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="px-4 py-10 text-center">
      <p className="font-semibold text-ink">{title}</p>
      {children && <div className="mx-auto mt-1 max-w-md text-sm text-ink-soft">{children}</div>}
    </div>
  );
}

export function ErrorBox({ error, onRetry }: { error: Error | null; onRetry?: () => void }) {
  if (!error) return null;
  return (
    <div role="alert" className="mb-4 rounded-xl border border-overspend/30 bg-overspend-soft px-4 py-3 text-sm text-overspend">
      {error.message}{' '}
      {onRetry && <button className="font-semibold underline underline-offset-2" onClick={onRetry}>Try again</button>}
    </div>
  );
}

// ---------------------------------------------------------------- badges
const tones = {
  green: 'bg-leaf-100 text-leaf', amber: 'bg-coin-soft text-coin-ink', red: 'bg-overspend-soft text-overspend',
  slate: 'bg-slate-soft text-slate', neutral: 'bg-sunken text-ink-soft border border-line',
} as const;
export function Badge({ tone = 'neutral', children }: { tone?: keyof typeof tones; children: ReactNode }) {
  return <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11.5px] font-semibold ${tones[tone]}`}>{children}</span>;
}
const TXN_TONE: Record<TxnStatus, keyof typeof tones> = { successful: 'green', pending: 'amber', failed: 'red', reversed: 'slate' };
export const TxnStatusBadge = ({ status }: { status: TxnStatus }) => (
  <Badge tone={TXN_TONE[status]}><span className="h-1.5 w-1.5 rounded-full bg-current" />{status[0]!.toUpperCase() + status.slice(1)}</Badge>
);
const TICKET_TONE: Record<TicketStatus, keyof typeof tones> = { open: 'amber', in_progress: 'green', waiting_on_student: 'slate', resolved: 'neutral', closed: 'neutral' };
export const TicketStatusBadge = ({ status }: { status: TicketStatus }) => <Badge tone={TICKET_TONE[status]}>{TICKET_STATUS_LABELS[status]}</Badge>;
const PRIORITY_TONE: Record<TicketPriority, keyof typeof tones> = { urgent: 'red', high: 'amber', normal: 'neutral', low: 'neutral' };
export const PriorityBadge = ({ priority }: { priority: TicketPriority }) => <Badge tone={PRIORITY_TONE[priority]}>{priority[0]!.toUpperCase() + priority.slice(1)}</Badge>;
export const RoleBadge = ({ role }: { role: StaffRole }) => (
  <Badge tone={role === 'super_admin' ? 'amber' : role === 'admin' ? 'green' : 'slate'}>{STAFF_ROLE_LABELS[role]}</Badge>
);

/** Monospace reference with copy-to-clipboard. */
export function Ref({ value, short }: { value: string; short?: boolean }) {
  const [copied, setCopied] = useState(false);
  return (
    <button type="button" title="Copy" onClick={(e) => { e.stopPropagation(); void navigator.clipboard?.writeText(value).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1200); }); }}
      className="rounded-md border border-line bg-sunken px-1.5 py-0.5 font-mono text-[11.5px] text-ink hover:border-leaf">
      {copied ? 'Copied' : short ? value.slice(0, 8) : value}
    </button>
  );
}

// ---------------------------------------------------------------- table
export interface Column<T> { key: string; header: ReactNode; cell: (row: T) => ReactNode; className?: string; hideBelow?: 'sm' | 'md' | 'lg' }
export function DataTable<T>({ columns, rows, rowKey, onRowClick, loading, empty, minWidth = 720, label }: {
  columns: Column<T>[]; rows: T[] | undefined; rowKey: (r: T) => string; onRowClick?: (r: T) => void;
  loading?: boolean; empty?: ReactNode; minWidth?: number; label: string;
}) {
  const hide = { sm: 'hidden sm:table-cell', md: 'hidden md:table-cell', lg: 'hidden lg:table-cell' };
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm" style={{ minWidth }} aria-label={label}>
        <thead>
          <tr className="border-b border-line bg-sunken/70">
            {columns.map((c) => (
              <th key={c.key} scope="col" className={`eyebrow whitespace-nowrap px-4 py-2.5 font-normal ${c.hideBelow ? hide[c.hideBelow] : ''} ${c.className ?? ''}`}>{c.header}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {loading && !rows?.length && Array.from({ length: 6 }, (_, i) => (
            <tr key={i}>{columns.map((c) => <td key={c.key} className="px-4 py-3"><div className="h-4 animate-pulse rounded bg-mint" /></td>)}</tr>
          ))}
          {rows?.map((r) => (
            <tr key={rowKey(r)}
              className={`${onRowClick ? 'cursor-pointer hover:bg-mint/60 focus-within:bg-mint/60' : ''} transition-colors ${loading ? 'opacity-60' : ''}`}
              onClick={onRowClick ? () => onRowClick(r) : undefined}
              onKeyDown={onRowClick ? (e) => { if (e.key === 'Enter') onRowClick(r); } : undefined}
              tabIndex={onRowClick ? 0 : undefined}>
              {columns.map((c) => <td key={c.key} className={`px-4 py-3 align-middle ${c.hideBelow ? hide[c.hideBelow] : ''} ${c.className ?? ''}`}>{c.cell(r)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
      {!loading && rows && rows.length === 0 && (empty ?? <EmptyState title="Nothing here yet" />)}
    </div>
  );
}

export function Pagination({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const first = total === 0 ? 0 : (page - 1) * pageSize + 1;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3 text-sm">
      <p className="text-ink-soft"><span className="num">{first.toLocaleString()}–{Math.min(page * pageSize, total).toLocaleString()}</span> of <span className="num">{total.toLocaleString()}</span></p>
      <div className="flex items-center gap-2">
        <button className="btn-ghost !min-h-[34px] !py-1" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</button>
        <span className="num text-xs text-ink-soft">{page} / {pages}</span>
        <button className="btn-ghost !min-h-[34px] !py-1" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</button>
      </div>
    </div>
  );
}

export function Tabs<V extends string>({ value, onChange, items, label }: {
  value: V; onChange: (v: V) => void; items: { value: V; label: ReactNode; count?: number }[]; label: string;
}) {
  return (
    <div role="tablist" aria-label={label} className="-mb-px flex gap-1 overflow-x-auto border-b border-line">
      {items.map((t) => (
        <button key={t.value} role="tab" aria-selected={value === t.value} onClick={() => onChange(t.value)}
          className={`whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-semibold transition-colors ${value === t.value ? 'border-leaf text-heading' : 'border-transparent text-ink-soft hover:text-ink'}`}>
          {t.label}{t.count !== undefined && <span className="num ml-1.5 rounded-full bg-sunken px-1.5 text-[11px] text-ink-soft">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- inputs
export function SearchBox({ value, onChange, placeholder, label }: { value: string; onChange: (v: string) => void; placeholder: string; label: string }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  useEffect(() => {
    const t = setTimeout(() => { if (text.trim() !== value) onChange(text.trim()); }, 350);
    return () => clearTimeout(t);
  }, [text]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="relative w-full sm:w-72">
      <svg className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-faint" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
      <input type="search" aria-label={label} className="field !pl-9" placeholder={placeholder} value={text} maxLength={80} onChange={(e) => setText(e.target.value)} />
    </div>
  );
}

export function Select<V extends string>({ value, onChange, options, label, className = '' }: {
  value: V; onChange: (v: V) => void; options: { value: V; label: string }[]; label: string; className?: string;
}) {
  return (
    <select aria-label={label} className={`field !w-auto ${className}`} value={value} onChange={(e) => onChange(e.target.value as V)}>
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}

/** Filters that live in the URL, so a filtered view can be bookmarked or shared with a colleague. */
export function useUrlFilters<K extends string>(defaults: Record<K, string>) {
  const [params, setParams] = useSearchParams();
  const values = useMemo(() => {
    const out = { ...defaults };
    for (const k of Object.keys(defaults) as K[]) { const v = params.get(k); if (v !== null) out[k] = v; }
    return out;
  }, [params]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = useCallback((patch: Partial<Record<K, string>>, resetPage = true) => {
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      for (const [k, v] of Object.entries(patch) as [K, string | undefined][]) {
        if (!v || v === defaults[k]) next.delete(k); else next.set(k, v);
      }
      if (resetPage && !('page' in patch)) next.delete('page');
      return next;
    }, { replace: true });
  }, [setParams]); // eslint-disable-line react-hooks/exhaustive-deps
  return [values, set] as const;
}

// ---------------------------------------------------------------- date range
const nairobiToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Nairobi' }).format(new Date());
const shift = (d: string, days: number) => new Date(Date.parse(`${d}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
export const PRESETS = [
  { id: 'today', label: 'Today', days: 1 }, { id: '7d', label: '7 days', days: 7 }, { id: '30d', label: '30 days', days: 30 },
  { id: '90d', label: '90 days', days: 90 }, { id: '12m', label: '12 months', days: 365 },
] as const;
export function presetRange(id: string) {
  const p = PRESETS.find((x) => x.id === id) ?? PRESETS[2];
  const to = nairobiToday();
  return { from: shift(to, -(p.days - 1)), to };
}

/** Preset chips plus custom from/to dates. Values are Nairobi calendar dates (YYYY-MM-DD). */
export function DateRange({ from, to, onChange }: { from: string; to: string; onChange: (r: { from: string; to: string }) => void }) {
  const active = PRESETS.find((p) => { const r = presetRange(p.id); return r.from === from && r.to === to; })?.id;
  const [custom, setCustom] = useState(!active);
  const id = useId();
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Date range">
      <div className="flex flex-wrap gap-1 rounded-full border border-line bg-surface p-1">
        {PRESETS.map((p) => (
          <button key={p.id} aria-pressed={active === p.id && !custom} onClick={() => { setCustom(false); onChange(presetRange(p.id)); }}
            className={`rounded-full px-3 py-1 text-xs font-semibold ${active === p.id && !custom ? 'bg-primary text-primary-fg' : 'text-ink-soft hover:bg-mint'}`}>{p.label}</button>
        ))}
        <button aria-pressed={custom} onClick={() => setCustom(true)} className={`rounded-full px-3 py-1 text-xs font-semibold ${custom ? 'bg-primary text-primary-fg' : 'text-ink-soft hover:bg-mint'}`}>Custom</button>
      </div>
      {custom && (
        <div className="flex items-center gap-1.5 text-xs">
          <label htmlFor={`${id}f`} className="sr-only">From</label>
          <input id={`${id}f`} type="date" className="field !w-auto !py-1.5" value={from} max={to} onChange={(e) => e.target.value && onChange({ from: e.target.value, to })} />
          <span className="text-ink-faint">to</span>
          <label htmlFor={`${id}t`} className="sr-only">To</label>
          <input id={`${id}t`} type="date" className="field !w-auto !py-1.5" value={to} min={from} max={nairobiToday()} onChange={(e) => e.target.value && onChange({ from, to: e.target.value })} />
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- overlays
export function Modal({ title, onClose, children, footer, wide }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'Tab' && ref.current) { // keep focus inside the dialog
        const f = ref.current.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
        if (!f.length) return;
        const first = f[0]!, last = f[f.length - 1]!;
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    window.addEventListener('keydown', onKey);
    ref.current?.querySelector<HTMLElement>('[autofocus], input, textarea, select, button')?.focus();
    return () => { window.removeEventListener('keydown', onKey); prev?.focus?.(); };
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 grid place-items-end bg-black/45 p-0 sm:place-items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} role="dialog" aria-modal="true" aria-label={title}
        className={`card w-full animate-rise rounded-b-none p-5 shadow-pop sm:rounded-b-card ${wide ? 'sm:max-w-2xl' : 'sm:max-w-md'}`}>
        <h2 className="text-lg font-semibold text-heading">{title}</h2>
        <div className="mt-3 text-sm">{children}</div>
        {footer && <div className="mt-5 flex flex-wrap justify-end gap-2">{footer}</div>}
      </div>
    </div>
  );
}

/**
 * Confirmation for a sensitive action. Asks for a reason (saved in the audit log) and,
 * optionally, for a word or reference to be typed exactly.
 */
export function ConfirmAction({ title, description, confirmLabel, danger, requireReason = true, typeToConfirm, onConfirm, onClose }: {
  title: string; description: ReactNode; confirmLabel: string; danger?: boolean; requireReason?: boolean; typeToConfirm?: string;
  onConfirm: (reason: string, typed: string) => Promise<void>; onClose: () => void;
}) {
  const [reason, setReason] = useState('');
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const ready = (!requireReason || reason.trim().length >= 5) && (!typeToConfirm || typed.trim().toUpperCase() === typeToConfirm.toUpperCase());
  async function go() {
    setBusy(true); setErr(null);
    try { await onConfirm(reason.trim(), typed.trim()); onClose(); }
    catch (e) { setErr((e as Error).message); setBusy(false); }
  }
  return (
    <Modal title={title} onClose={onClose} footer={<>
      <button className="btn-ghost" onClick={onClose}>Cancel</button>
      <button className={danger ? 'btn bg-overspend text-white hover:bg-overspend/90' : 'btn-primary'} disabled={!ready || busy} onClick={() => void go()}>
        {busy ? 'Working…' : confirmLabel}
      </button>
    </>}>
      <div className="text-ink-soft">{description}</div>
      {requireReason && (
        <label className="mt-4 block">
          <span className="text-sm font-semibold text-ink">Reason <span className="font-normal text-ink-faint">(saved in the audit log)</span></span>
          <textarea className="field mt-1" rows={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
        </label>
      )}
      {typeToConfirm && (
        <label className="mt-3 block">
          <span className="text-sm font-semibold text-ink">Type <span className="num rounded bg-sunken px-1">{typeToConfirm}</span> to confirm</span>
          <input className="field num mt-1 uppercase" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} />
        </label>
      )}
      {err && <p role="alert" className="mt-3 text-sm text-overspend">{err}</p>}
    </Modal>
  );
}

export function Drawer({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-40 bg-black/35" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside role="dialog" aria-modal="true" aria-label={title} className="absolute right-0 top-0 flex h-full w-full max-w-lg animate-slidein flex-col border-l border-line bg-surface shadow-pop">
        <div className="flex items-center justify-between border-b border-line px-5 py-4">
          <h2 className="font-semibold text-heading">{title}</h2>
          <button className="rounded-full p-2 text-ink-soft hover:bg-mint" onClick={onClose} aria-label="Close">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-5">{children}</div>
      </aside>
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-line py-2.5 text-sm last:border-0">
      <dt className="shrink-0 text-ink-soft">{label}</dt>
      <dd className="min-w-0 text-right text-ink">{children}{hint && <p className="text-xs text-ink-faint">{hint}</p>}</dd>
    </div>
  );
}

// ---------------------------------------------------------------- toasts
type Toast = { id: number; text: string; tone: 'ok' | 'err' };
const ToastCtx = createContext<(text: string, tone?: 'ok' | 'err') => void>(() => {});
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((text: string, tone: 'ok' | 'err' = 'ok') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed bottom-4 right-4 z-[60] flex flex-col gap-2" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`pointer-events-auto animate-rise rounded-xl px-4 py-3 text-sm font-medium shadow-pop ${t.tone === 'ok' ? 'bg-primary text-primary-fg' : 'bg-overspend text-white'}`}>{t.text}</div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);
