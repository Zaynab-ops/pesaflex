import { useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { forgotPasswordInput, loginInput } from '@shared/schemas';
import { LogoMark } from '../../components/Logo';
import { PasswordInput } from '../../components/PasswordInput';
import { ResetPasswordForm } from '../../components/ResetPasswordForm';
import { api, ApiError } from '../../lib/api';
import { useAdmin } from '../session';

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-screen bg-paper lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <div className="relative hidden overflow-hidden bg-sidebar p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="flex items-center gap-3">
          <LogoMark size={40} className="rounded-[11px] ring-1 ring-white/15" />
          <span className="font-display text-2xl font-extrabold">Pesa<span className="text-coin">Flex</span></span>
        </div>
        <div>
          <p className="font-mono text-xs uppercase tracking-[0.22em] text-coin">Staff only</p>
          <p className="mt-3 max-w-md font-display text-[40px] font-bold leading-[1.08]">Admin console</p>
          <p className="mt-4 max-w-sm text-white/60">Every sign-in, view and change here is recorded in a tamper-evident audit log.</p>
        </div>
        <p className="font-mono text-[11px] text-white/35">Sessions end after inactivity and when the browser closes.</p>
        <svg className="pointer-events-none absolute -right-24 bottom-24 opacity-[0.07]" width="420" height="420" viewBox="0 0 100 100" aria-hidden="true">
          {[0, 1, 2, 3, 4, 5].map((i) => <circle key={i} cx="50" cy="50" r={14 + i * 7} fill="none" stroke="#E3A82B" strokeWidth="0.6" />)}
        </svg>
      </div>
      <div className="grid place-items-center p-6">
        <div className="w-full max-w-sm">
          <div className="mb-8 flex items-center gap-2.5 lg:hidden">
            <LogoMark size={36} className="rounded-[10px]" />
            <span className="font-display text-xl font-extrabold text-heading">PesaFlex <span className="font-sans text-sm font-semibold text-ink-soft">Admin</span></span>
          </div>
          {children}
        </div>
      </div>
    </div>
  );
}

export function AdminResetPassword() {
  return <Frame><ResetPasswordForm area="staff" /></Frame>;
}

export function AdminLogin() {
  const { me, ready, login } = useAdmin();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const [mode, setMode] = useState<'signin' | 'forgot' | 'sent'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (ready && me) return <Navigate to="/admin" replace />;

  async function signIn() {
    setErr(null);
    const check = loginInput.safeParse({ email, password });
    if (!check.success) return setErr('Enter your work email and password.');
    setBusy(true);
    try {
      await login(check.data.email, check.data.password);
      nav('/admin', { replace: true });
    } catch (e) {
      setErr(e instanceof ApiError && e.status === 429 ? 'Too many attempts. Wait 15 minutes, then try again.' : e instanceof ApiError ? e.message : 'Could not reach the server. Check your connection.');
      setBusy(false);
    }
  }
  async function forgot() {
    setErr(null);
    const check = forgotPasswordInput.safeParse({ email });
    if (!check.success) return setErr('Enter your work email.');
    setBusy(true);
    try { await api.post('/api/admin/auth/password/forgot', check.data); setMode('sent'); }
    catch (e) { setErr(e instanceof ApiError ? e.message : 'Could not send the link'); }
    finally { setBusy(false); }
  }

  return (
    <Frame>
      {params.get('expired') && mode === 'signin' && (
        <p role="status" className="mb-5 rounded-xl border border-coin/40 bg-coin-soft px-4 py-3 text-sm text-coin-ink">Your session ended after a period of inactivity. Sign in again to continue.</p>
      )}
      {params.get('signedout') && mode === 'signin' && (
        <p role="status" className="mb-5 rounded-xl border border-line bg-sunken px-4 py-3 text-sm text-ink-soft">You have signed out.</p>
      )}
      {mode === 'sent' ? (
        <div>
          <h1 className="text-2xl font-bold text-heading">Check your email</h1>
          <p className="mt-2 text-sm text-ink-soft">If <span className="font-semibold text-ink">{email}</span> belongs to a staff account, a reset link is on its way. It works once and expires in 30 minutes.</p>
          <button className="btn-ghost mt-6" onClick={() => { setMode('signin'); setPassword(''); }}>Back to sign-in</button>
        </div>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); void (mode === 'signin' ? signIn() : forgot()); }} noValidate className="space-y-4">
          <div>
            <h1 className="text-2xl font-bold text-heading">{mode === 'signin' ? 'Staff sign-in' : 'Reset your password'}</h1>
            <p className="mt-1 text-sm text-ink-soft">{mode === 'signin' ? 'Use the work email your super administrator registered.' : 'We will email you a single-use link.'}</p>
          </div>
          <div>
            <label htmlFor="a-email" className="block text-sm font-semibold text-ink">Work email</label>
            <input id="a-email" type="email" autoComplete="username" className="field mt-1" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
          </div>
          {mode === 'signin' && <PasswordInput label="Password" value={password} onChange={setPassword} autoComplete="current-password" />}
          {err && <p role="alert" className="text-sm text-overspend">{err}</p>}
          <button className="btn-primary w-full" disabled={busy}>{busy ? 'Please wait…' : mode === 'signin' ? 'Sign in' : 'Send reset link'}</button>
          <button type="button" className="w-full text-center text-sm font-semibold text-ink-soft underline-offset-4 hover:text-ink hover:underline"
            onClick={() => { setMode(mode === 'signin' ? 'forgot' : 'signin'); setErr(null); }}>
            {mode === 'signin' ? 'Forgot password?' : 'Back to sign-in'}
          </button>
        </form>
      )}
    </Frame>
  );
}
