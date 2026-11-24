import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiError } from '../lib/api';
import { PasswordInput } from './PasswordInput';

/**
 * Sets a new password from an emailed link. The token is read from the URL fragment
 * (#token=…), which browsers never send to servers, then removed from the address bar.
 */
export function ResetPasswordForm({ area }: { area: 'student' | 'staff' }) {
  const [token] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('token') ?? '');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [state, setState] = useState<'form' | 'busy' | 'done'>('form');
  const [err, setErr] = useState<string | null>(null);
  const min = area === 'staff' ? 12 : 10;
  useEffect(() => { if (window.location.hash) history.replaceState(null, '', window.location.pathname); }, []);
  const signIn = area === 'staff' ? '/admin/login' : '/login';

  async function submit() {
    setErr(null);
    if (pw.length < min) return setErr(`Use at least ${min} characters.`);
    if (pw !== pw2) return setErr('The two passwords do not match.');
    setState('busy');
    try {
      await api.post(area === 'staff' ? '/api/admin/auth/password/reset' : '/api/auth/password/reset', { token, password: pw });
      setState('done');
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Could not set the password');
      setState('form');
    }
  }

  if (!token) return (
    <div>
      <h1 className="text-2xl font-bold text-heading">This link is incomplete</h1>
      <p className="mt-2 text-sm text-ink-soft">Open the link from your email again, or ask for a new one from the sign-in page.</p>
      <Link to={signIn} className="btn-primary mt-6">Go to sign-in</Link>
    </div>
  );
  if (state === 'done') return (
    <div>
      <h1 className="text-2xl font-bold text-heading">Password saved</h1>
      <p className="mt-2 text-sm text-ink-soft">For your security you have been signed out on every device. Sign in with your new password.</p>
      <Link to={signIn} className="btn-primary mt-6">Sign in</Link>
    </div>
  );
  return (
    <form onSubmit={(e) => { e.preventDefault(); void submit(); }} noValidate className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold text-heading">Choose a new password</h1>
        <p className="mt-1 text-sm text-ink-soft">At least {min} characters, with letters and numbers. Avoid your name or email.</p>
      </div>
      <PasswordInput label="New password" value={pw} onChange={setPw} autoComplete="new-password" />
      <PasswordInput label="Type it again" value={pw2} onChange={setPw2} autoComplete="new-password" />
      {err && <p role="alert" className="text-sm text-overspend">{err}</p>}
      <button className="btn-primary w-full" disabled={state === 'busy'}>{state === 'busy' ? 'Saving…' : 'Save password'}</button>
    </form>
  );
}
