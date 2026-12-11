import { useEffect, useId, useRef, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';

/* Building blocks for the student app, following the SFSP wireframes:
   a green title bar, white panels, mint "highlight" panels, green labels and thin progress bars. */

// ---------------------------------------------------------------- icons (inline, no icon font)
const PATHS = {
  home: 'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
  plan: 'M7 3v3M17 3v3M4 8h16M5 5h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM8 12h3M8 16h6',
  add: 'M12 5v14M5 12h14',
  goals: 'M5 21V4M5 4h11l-2 4 2 4H5',
  support: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm0 5a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM5.6 5.6l3.6 3.6M14.8 14.8l3.6 3.6M18.4 5.6l-3.6 3.6M9.2 14.8l-3.6 3.6',
  bell: 'M6 16V11a6 6 0 1 1 12 0v5l2 2H4zM10 20a2 2 0 0 0 4 0',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0',
  back: 'M15 5l-7 7 7 7',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4',
  camera: 'M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  pin: 'M12 21s-7-6.2-7-12a7 7 0 0 1 14 0c0 5.8-7 12-7 12zm0-9.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
  moon: 'M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z',
  sun: 'M12 4V2M12 22v-2M4 12H2M22 12h-2M5.6 5.6 4.2 4.2M19.8 19.8l-1.4-1.4M5.6 18.4l-1.4 1.4M19.8 4.2l-1.4 1.4M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10z',
  chevron: 'M9 6l6 6-6 6',
  share: 'M12 15V3M8 7l4-4 4 4M5 12v7a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-7',
  users: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 6.5M18 14.5a6.5 6.5 0 0 1 3.5 5.5',
  phone: 'M8 2h8a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1zM11 18h2',
  spark: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z',
  chart: 'M4 20h16M7 16v-5M12 16V6M17 16v-8',
} as const;
export type IconName = keyof typeof PATHS;
export function Icon({ name, size = 20, className = '' }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9}
      strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true" focusable="false">
      <path d={PATHS[name]} />
    </svg>
  );
}

// ---------------------------------------------------------------- page frame
/** One screen: the green title bar (with optional back button and actions) and the content below. */
export function Screen({ title, back, right, children }: { title: string; back?: string | true; right?: ReactNode; children: ReactNode }) {
  const nav = useNavigate();
  useEffect(() => { document.title = `${title} · PesaFlex`; }, [title]);
  return (
    <>
      <header className="sticky top-0 z-20 bg-appbar text-white shadow-[0_1px_0_rgba(0,0,0,.08)] pt-[env(safe-area-inset-top)]">
        <div className="mx-auto flex h-14 max-w-2xl items-center gap-1 px-2 sm:px-4">
          {back && (
            <button className="grid h-11 w-11 place-items-center rounded-full hover:bg-white/10" aria-label="Back"
              onClick={() => (back === true ? nav(-1) : nav(back))}>
              <Icon name="back" size={22} />
            </button>
          )}
          <h1 className={`min-w-0 flex-1 truncate font-display text-[21px] font-bold ${back ? '' : 'pl-2'}`}>{title}</h1>
          {right}
        </div>
      </header>
      <div className="mx-auto max-w-2xl px-4 pb-28 pt-4 lg:pb-12">{children}</div>
    </>
  );
}

export function BarButton({ icon, label, badge, onClick }: { icon: IconName; label: string; badge?: number; onClick: () => void }) {
  return (
    <button className="relative grid h-11 w-11 place-items-center rounded-full hover:bg-white/10" aria-label={badge ? `${label}, ${badge} unread` : label} onClick={onClick}>
      <Icon name={icon} size={22} />
      {!!badge && (
        <span className="absolute right-1.5 top-1.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-coin px-1 text-[11px] font-bold text-forest">
          {badge > 9 ? '9+' : badge}
        </span>
      )}
    </button>
  );
}

// ---------------------------------------------------------------- panels and text
type Variant = 'plain' | 'highlight' | 'warn' | 'bad';
const PANEL: Record<Variant, string> = {
  plain: 'border border-line bg-surface',
  highlight: 'border-[1.5px] border-leaf/50 bg-mint',
  warn: 'border border-coin/50 bg-coin-soft text-coin-ink',
  bad: 'border border-overspend/40 bg-overspend-soft text-overspend',
};
export function Panel({ variant = 'plain', className = '', children, as = 'section' }: {
  variant?: Variant; className?: string; children: ReactNode; as?: 'section' | 'div' | 'li';
}) {
  const Tag = as;
  return <Tag className={`mb-3 rounded-2xl p-4 ${PANEL[variant]} ${className}`}>{children}</Tag>;
}

export function Label({ children, right, id }: { children: ReactNode; right?: ReactNode; id?: string }) {
  return (
    <div className="mb-1.5 flex items-center justify-between gap-2">
      <h2 id={id} className="font-mono text-[11.5px] font-medium uppercase tracking-[0.13em] text-leaf">{children}</h2>
      {right}
    </div>
  );
}

/** Progress bar. Over 100% shows full and red. */
export function Bar({ percent, tone = 'good', label, className = '' }: { percent: number; tone?: 'good' | 'bad'; label?: string; className?: string }) {
  const p = Math.max(0, Math.min(100, Number.isFinite(percent) ? percent : 0));
  return (
    <div className={`h-2 overflow-hidden rounded-full bg-line ${className}`} role="progressbar" aria-valuemin={0} aria-valuemax={100}
      aria-valuenow={Math.round(p)} aria-label={label}>
      <div className={`h-full rounded-full transition-[width] duration-500 ${tone === 'bad' ? 'bg-overspend' : 'bg-leaf'}`} style={{ width: `${p}%` }} />
    </div>
  );
}

export function Row({ left, right, strong, last }: { left: ReactNode; right: ReactNode; strong?: boolean; last?: boolean }) {
  return (
    <div className={`flex items-baseline justify-between gap-3 py-2.5 ${last ? '' : 'border-b border-line'}`}>
      <span className={`min-w-0 ${strong ? 'font-semibold text-heading' : 'text-ink'}`}>{left}</span>
      <span className={`num shrink-0 text-right ${strong ? 'font-semibold text-heading' : 'text-ink'}`}>{right}</span>
    </div>
  );
}

export function Segmented<T extends string>({ value, onChange, options, label }: {
  value: T; onChange: (v: T) => void; options: { value: T; label: string }[]; label: string;
}) {
  return (
    <div role="tablist" aria-label={label} className="mb-4 grid rounded-xl border-[1.5px] border-primary p-0.5" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
      {options.map((o) => (
        <button key={o.value} role="tab" aria-selected={value === o.value} onClick={() => onChange(o.value)}
          className={`min-h-[38px] rounded-[9px] px-1 text-sm font-semibold transition-colors ${value === o.value ? 'bg-primary text-primary-fg' : 'text-ink hover:bg-mint'}`}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Chip({ label, selected, onClick, suggested }: { label: string; selected: boolean; onClick: () => void; suggested?: boolean }) {
  return (
    <button type="button" aria-pressed={selected} onClick={onClick} aria-description={suggested ? 'Suggested' : undefined}
      className={`inline-flex min-h-[36px] items-center gap-1 rounded-full border px-3.5 text-sm transition-colors ${selected ? 'border-primary bg-primary font-semibold text-primary-fg' : suggested ? 'border-dashed border-primary bg-mint text-heading' : 'border-line bg-surface text-ink hover:bg-mint'}`}>
      {suggested && <Icon name="spark" size={13} />}{label}
    </button>
  );
}
export const ChipRow = ({ children }: { children: ReactNode }) => <div className="mb-4 flex flex-wrap gap-2">{children}</div>;

export function Field({ label, error, hint, children, htmlFor }: { label: string; error?: string; hint?: string; children: ReactNode; htmlFor: string }) {
  return (
    <div className="mb-4">
      <label htmlFor={htmlFor} className="mb-1.5 block font-mono text-[11.5px] font-medium uppercase tracking-[0.13em] text-leaf">{label}</label>
      {children}
      {hint && !error && <p className="mt-1 text-xs text-ink-faint">{hint}</p>}
      {error && <p className="mt-1 text-sm text-overspend" role="alert">{error}</p>}
    </div>
  );
}

/** The big "KES 45,000" amount box from the wireframes. */
export function AmountBox({ label, value, onChange, error, autoFocus }: { label: string; value: string; onChange: (v: string) => void; error?: string; autoFocus?: boolean }) {
  const id = useId();
  return (
    <Field label={label} error={error} htmlFor={id}>
      <div className={`flex items-center rounded-xl border-[1.5px] bg-surface px-3 ${error ? 'border-overspend' : 'border-line focus-within:border-leaf'} focus-within:ring-2 focus-within:ring-coin/70`}>
        <span className="font-display text-2xl font-bold text-ink-soft">KES</span>
        <input id={id} inputMode="decimal" autoComplete="off" autoFocus={autoFocus} placeholder="0"
          className="num min-w-0 flex-1 bg-transparent px-2 py-3 font-display text-[28px] font-bold text-heading outline-none focus-visible:ring-0 focus-visible:ring-offset-0 placeholder:text-ink-faint"
          value={value} aria-invalid={!!error} onChange={(e) => onChange(e.target.value.replace(/[^0-9.,]/g, ''))} />
      </div>
    </Field>
  );
}

export function Notice({ tone = 'bad', children }: { tone?: 'bad' | 'good'; children: ReactNode }) {
  if (!children) return null;
  return (
    <div role={tone === 'bad' ? 'alert' : 'status'} className={`mb-3 rounded-xl px-4 py-3 text-sm ${tone === 'bad' ? 'bg-overspend-soft text-overspend' : 'bg-mint text-heading'}`}>
      {children}
    </div>
  );
}

export function Empty({ title, body, children }: { title: string; body: string; children?: ReactNode }) {
  return (
    <div className="rounded-2xl border border-dashed border-line px-5 py-8 text-center">
      <p className="font-display text-lg font-bold text-heading">{title}</p>
      <p className="mx-auto mt-1 max-w-sm text-sm text-ink-soft">{body}</p>
      {children}
    </div>
  );
}

export const Loading = () => (
  <div className="space-y-3" aria-busy="true" aria-label="Loading">
    {[120, 92, 72].map((h) => <div key={h} className="animate-pulse rounded-2xl bg-mint" style={{ height: h }} />)}
  </div>
);

/** Focuses the first invalid field after a failed submit. */
export function useFocusError(dep: unknown) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!dep) return;
    ref.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [dep]);
  return ref;
}

/** Turns "2,500" or "2500.50" into cents, or NaN. */
export function readCents(s: string): number {
  const n = Number(s.replace(/,/g, '').trim());
  return s.trim() && Number.isFinite(n) && n > 0 && /^\d+(\.\d{1,2})?$/.test(s.replace(/,/g, '').trim()) ? Math.round(n * 100) : NaN;
}
