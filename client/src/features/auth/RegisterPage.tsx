import { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { registerInput, type SessionUser } from '@shared/schemas';
import { api, ApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { usePlatformStatus } from '../../lib/status';
import { PasswordInput } from '../../components/PasswordInput';
import { ResetPasswordForm } from '../../components/ResetPasswordForm';
import { AuthFrame } from './LoginPage';

export function RegisterPage() {
  const { user, setSignedIn } = useAuth();
  const status = usePlatformStatus();
  const nav = useNavigate();
  const [form, setForm] = useState({ fullName: '', email: '', phone: '', university: '', password: '' });
  const [consent, setConsent] = useState(false);
  const [channels, setChannels] = useState<string[]>(['email']);
  const [showNotice, setShowNotice] = useState(false);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  if (user) return <Navigate to="/" replace />;
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit() {
    const body = { ...form, phone: form.phone.trim() || undefined, university: form.university.trim() || undefined,
      consent: consent || undefined, alertChannels: channels.filter((c) => c !== 'sms' || form.phone.trim()) };
    const check = registerInput.safeParse(body);
    const e: Record<string, string> = {};
    if (!check.success) for (const i of check.error.issues) e[String(i.path[0])] ??= i.message;
    if (form.password.length < status.passwordMinLength) e.password = `Use at least ${status.passwordMinLength} characters`;
    else if (!/[A-Za-z]/.test(form.password) || !/\d/.test(form.password)) e.password = 'Use both letters and numbers';
    setErrs(e);
    if (Object.keys(e).length || !check.success) return;
    setBusy(true);
    try {
      const r = await api.post<{ user: SessionUser }>('/api/auth/register', check.data);
      setSignedIn(r.user);
      nav('/', { replace: true });
    } catch (err) {
      if (err instanceof ApiError && err.details) setErrs(Object.fromEntries(err.details.map((d) => [d.path, d.message])));
      setErrs((x) => ({ ...x, form: err instanceof ApiError ? err.message : 'Could not create your account' }));
      setBusy(false);
    }
  }

  if (!status.registrationOpen) return (
    <AuthFrame>
      <h1 className="text-3xl font-extrabold text-forest">Sign-ups are paused</h1>
      <p className="mt-2 text-sm text-ink-soft">New accounts are not being created at the moment. Please try again later.</p>
      <Link to="/login" className="btn-ghost mt-6">Back to sign in</Link>
    </AuthFrame>
  );

  const err = (k: string) => errs[k] && <p className="mt-1 text-xs text-overspend">{errs[k]}</p>;
  return (
    <AuthFrame>
      <form onSubmit={(e) => { e.preventDefault(); void submit(); }} noValidate className="space-y-4">
        <div>
          <h1 className="text-3xl font-extrabold text-forest">Create your account</h1>
          <p className="mt-1 text-sm text-ink-soft">Free for students. Takes a minute.</p>
        </div>
        <div><label htmlFor="r-name" className="block text-sm font-semibold">Full name</label>
          <input id="r-name" autoComplete="name" className="field mt-1" value={form.fullName} onChange={set('fullName')} maxLength={80} aria-invalid={!!errs.fullName} />{err('fullName')}</div>
        <div><label htmlFor="r-email" className="block text-sm font-semibold">Email</label>
          <input id="r-email" type="email" inputMode="email" autoComplete="email" className="field mt-1" value={form.email} onChange={set('email')} aria-invalid={!!errs.email} />{err('email')}</div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div><label htmlFor="r-phone" className="block text-sm font-semibold">M-Pesa number <span className="font-normal text-ink-faint">(optional)</span></label>
            <input id="r-phone" type="tel" inputMode="tel" autoComplete="tel" placeholder="0712 345 678" className="field mt-1" value={form.phone} onChange={set('phone')} aria-invalid={!!errs.phone} />{err('phone')}</div>
          <div><label htmlFor="r-uni" className="block text-sm font-semibold">University <span className="font-normal text-ink-faint">(optional)</span></label>
            <input id="r-uni" className="field mt-1" value={form.university} onChange={set('university')} maxLength={80} /></div>
        </div>
        <div><PasswordInput label="Password" value={form.password} onChange={(password) => setForm((f) => ({ ...f, password }))} autoComplete="new-password"
          hint={`At least ${status.passwordMinLength} characters, with letters and numbers.`} invalid={!!errs.password} />{err('password')}</div>
        <fieldset>
          <legend className="text-sm font-semibold">Alerts outside the app <span className="font-normal text-ink-faint">(you can change this later)</span></legend>
          <div className="mt-1.5 flex flex-wrap gap-2">
            {([['push', 'Push'], ['sms', 'SMS'], ['email', 'E-mail']] as const).map(([v, l]) => (
              <label key={v} className={`inline-flex min-h-[36px] cursor-pointer items-center gap-2 rounded-full border px-3 text-sm ${channels.includes(v) ? 'border-primary bg-mint' : 'border-line'}`}>
                <input type="checkbox" className="accent-[rgb(var(--primary))]" checked={channels.includes(v)} disabled={v === 'sms' && !form.phone.trim()}
                  onChange={(e) => setChannels((c) => (e.target.checked ? [...c, v] : c.filter((x) => x !== v)))} />{l}
              </label>
            ))}
          </div>
          {!form.phone.trim() && <p className="mt-1 text-xs text-ink-faint">Add your number above to get SMS alerts.</p>}
        </fieldset>
        <div>
          <label className="flex items-start gap-2.5 text-sm">
            <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[rgb(var(--primary))]" checked={consent} onChange={(e) => setConsent(e.target.checked)} aria-invalid={!!errs.consent} />
            <span>I agree that PesaFlex keeps the details and money records I enter to plan my spending, as described in the{' '}
              <button type="button" className="font-semibold text-leaf underline" onClick={() => setShowNotice((x) => !x)}>privacy notice</button>.</span>
          </label>
          {showNotice && (
            <div className="mt-2 rounded-xl bg-sunken p-3 text-xs leading-relaxed text-ink-soft">
              PesaFlex (Kenya Data Protection Act, 2019) keeps only what it needs: your name, e-mail, optional phone and university, and the money records you add.
              It never asks for or stores your M-PESA PIN, bank or card details. Receipt photos are stored encrypted. Staff see totals, not your plan.
              You can download all your data or delete your account at any time under Profile.
            </div>
          )}
          {err('consent')}
        </div>
        {errs.form && <p role="alert" className="text-sm text-overspend">{errs.form}</p>}
        <button className="btn-primary w-full !py-3" disabled={busy}>{busy ? 'Creating account…' : 'Create account'}</button>
        <p className="text-center text-sm text-ink-soft">Already have an account? <Link to="/login" className="font-semibold text-leaf hover:underline">Sign in</Link></p>
      </form>
    </AuthFrame>
  );
}

export function StudentResetPasswordPage() {
  return <AuthFrame><ResetPasswordForm area="student" /></AuthFrame>;
}
