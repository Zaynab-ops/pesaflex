import { useState, type ReactNode } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { forgotPasswordInput, loginInput } from '@shared/schemas';
import { api, ApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { usePlatformStatus } from '../../lib/status';
import { LogoMark } from '../../components/Logo';
import { PasswordInput } from '../../components/PasswordInput';

/** The student sign-in frame: brand panel on wide screens, form on the right. */
export function AuthFrame({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="relative hidden overflow-hidden bg-forest p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <span className="font-display text-2xl font-extrabold">Pesa<span className="text-coin">Flex</span></span>
        <div>
          <LogoMark size={120} className="mb-8 rounded-[28px] ring-1 ring-white/15" />
          <p className="font-display text-5xl font-extrabold leading-[1.05]">Make the HELB<br />last the semester.</p>
          <p className="mt-4 max-w-sm text-white/70">Plan your shillings across rent, fare, food and bundles, and see the day your money runs out before it happens.</p>
        </div>
        <p className="font-mono text-xs text-white/40">Built for Kenyan campus life</p>
      </div>
      <div className="grid place-items-center p-6">
        <div className="w-full max-w-sm">
          <LogoMark size={56} className="mb-6 lg:hidden" />
          {children}
        </div>
      </div>
    </div>
  );
}

export function LoginPage() {
  const { user, login } = useAuth();
  const status = usePlatformStatus();
  const nav = useNavigate();
  const from = (useLocation().state as { from?: string } | null)?.from;
  const [mode, setMode] = useState<'signin' | 'forgot' | 'sent'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (user) return <Navigate to="/" replace />;

  async function submit() {
    setErr(null);
    if (mode === 'forgot') {
      const check = forgotPasswordInput.safeParse({ email });
      if (!check.success) { setErr('Enter the email you signed up with.'); return; }
      setBusy(true);
      try { await api.post('/api/auth/password/forgot', check.data); setMode('sent'); }
      catch (e) { setErr(e instanceof ApiError ? e.message : 'Could not send the link'); }
      finally { setBusy(false); }
      return;
    }
    const check = loginInput.safeParse({ email, password });
    if (!check.success) { setErr('Enter your email and password.'); return; }
    setBusy(true);
    try {
      await login(check.data.email, check.data.password);
      nav(from && !from.startsWith('/admin') ? from : '/', { replace: true });
    } catch (e) {
      setErr(e instanceof ApiError && e.status === 429 ? 'Too many attempts. Wait a few minutes and try again.' : e instanceof ApiError ? e.message : 'Could not reach PesaFlex. Check your connection.');
      setBusy(false);
    }
  }

  if (mode === 'sent') return (
    <AuthFrame>
      <h1 className="text-3xl font-extrabold text-forest">Check your email</h1>
      <p className="mt-2 text-sm text-ink-soft">If <span className="font-semibold text-ink">{email}</span> has a PesaFlex account, we have sent a link to reset your password. It works once, for 30 minutes.</p>
      <button className="btn-ghost mt-6" onClick={() => { setMode('signin'); setPassword(''); }}>Back to sign in</button>
    </AuthFrame>
  );

  return (
    <AuthFrame>
      <form onSubmit={(e) => { e.preventDefault(); void submit(); }} noValidate>
        <h1 className="text-3xl font-extrabold text-forest">{mode === 'signin' ? 'Sign in' : 'Forgot your password?'}</h1>
        <p className="mt-1 text-sm text-ink-soft">{mode === 'signin' ? 'Welcome back. Pick up where your plan left off.' : 'Enter your email and we will send you a reset link.'}</p>
        <label htmlFor="email" className="mt-6 block text-sm font-semibold">Email</label>
        <input id="email" type="email" autoComplete="username" inputMode="email" className="field mt-1" value={email} onChange={(e) => setEmail(e.target.value)} />
        {mode === 'signin' && <div className="mt-4"><PasswordInput label="Password" value={password} onChange={setPassword} autoComplete="current-password" /></div>}
        {err && <p role="alert" className="mt-3 text-sm text-overspend">{err}</p>}
        <button className="btn-primary mt-6 w-full !py-3" disabled={busy}>{busy ? 'Please wait…' : mode === 'signin' ? 'Sign in' : 'Send reset link'}</button>
        <button type="button" className="mt-3 w-full text-center text-sm font-semibold text-ink-soft hover:text-ink hover:underline" onClick={() => { setMode(mode === 'signin' ? 'forgot' : 'signin'); setErr(null); }}>
          {mode === 'signin' ? 'Forgot password?' : 'Back to sign in'}
        </button>
        {mode === 'signin' && status.registrationOpen && (
          <p className="mt-8 border-t border-line pt-6 text-center text-sm text-ink-soft">New to PesaFlex? <Link to="/register" className="font-semibold text-leaf hover:underline">Create an account</Link></p>
        )}
      </form>
    </AuthFrame>
  );
}
