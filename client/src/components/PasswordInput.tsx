import { useId, useState } from 'react';

/** Password field with a show/hide toggle. */
export function PasswordInput({ label, value, onChange, autoComplete, hint, invalid }: {
  label: string; value: string; onChange: (v: string) => void; autoComplete: 'current-password' | 'new-password'; hint?: string; invalid?: boolean;
}) {
  const [show, setShow] = useState(false);
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-semibold text-ink">{label}</label>
      <div className="relative mt-1">
        <input id={id} type={show ? 'text' : 'password'} autoComplete={autoComplete} className="field pr-16" value={value}
          onChange={(e) => onChange(e.target.value)} aria-invalid={invalid} aria-describedby={hint ? `${id}-h` : undefined} maxLength={128} />
        <button type="button" onClick={() => setShow((s) => !s)} aria-pressed={show}
          className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-lg px-2.5 py-1 text-xs font-semibold text-ink-soft hover:bg-mint">
          {show ? 'Hide' : 'Show'}
        </button>
      </div>
      {hint && <p id={`${id}-h`} className="mt-1 text-xs text-ink-faint">{hint}</p>}
    </div>
  );
}
