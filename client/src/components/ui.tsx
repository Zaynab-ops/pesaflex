import type { ReactNode } from 'react';

export function PageHeader({ eyebrow, title, children }: { eyebrow?: string; title: string; children?: ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        {eyebrow && <p className="eyebrow mb-1">{eyebrow}</p>}
        <h1 className="text-[28px] font-extrabold leading-tight text-forest sm:text-[34px]">{title}</h1>
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </header>
  );
}

export function StatCard({ label, value, note, tone = 'default' }: {
  label: string; value: ReactNode; note?: ReactNode; tone?: 'default' | 'warn' | 'good';
}) {
  const noteColor = tone === 'warn' ? 'text-overspend' : tone === 'good' ? 'text-leaf' : 'text-ink-soft';
  return (
    <div className="card p-4 sm:p-5">
      <p className="eyebrow">{label}</p>
      <p className="num mt-2 text-[22px] font-medium text-ink sm:text-[26px]">{value}</p>
      {note && <p className={`mt-1 text-xs ${noteColor}`}>{note}</p>}
    </div>
  );
}

export function Section({ title, aside, children, className = '', id }: { title: string; aside?: ReactNode; children: ReactNode; className?: string; id?: string }) {
  return (
    <section id={id} className={`card p-4 sm:p-6 ${className}`}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold text-forest">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function ErrorNote({ error, onRetry }: { error: Error | null; onRetry?: () => void }) {
  if (!error) return null;
  return (
    <div role="alert" className="rounded-xl border border-overspend/30 bg-overspend-soft px-4 py-3 text-sm text-overspend">
      {error.message}{' '}
      {onRetry && <button className="font-semibold underline" onClick={onRetry}>Try again</button>}
    </div>
  );
}

export function Skeleton({ className = '' }: { className?: string }) {
  return <div className={`animate-pulse rounded-xl bg-mint ${className}`} />;
}
