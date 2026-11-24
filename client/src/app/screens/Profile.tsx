import { useEffect, useId, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { FUNDING_LABELS } from '@shared/planning';
import { ApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useAsync } from '../../lib/useAsync';
import { ksh, pf, shortDay, type Profile as ProfileT } from '../data';
import { useStudentTheme } from '../Shell';
import { download } from '../../lib/api';
import { forgetEverything, queued } from '../../lib/offline';
import type { AlertChannel } from '@shared/groups';
import { Field, Label, Loading, Notice, Panel, Row, Screen, Segmented } from '../ui';

/** Account details, appearance, the current plan and signing out. */
export default function Profile() {
  const { logout } = useAuth();
  const nav = useNavigate();
  const { theme, setTheme } = useStudentTheme();
  const data = useAsync(async () => {
    const [profile, plan] = await Promise.all([pf.profile(), pf.currentPlan()]);
    return { profile, plan };
  }, []);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [ending, setEnding] = useState(false);
  const [error, setError] = useState('');

  async function endPlan(id: string) {
    setEnding(true); setError('');
    try { await pf.closePlan(id); data.reload(); setConfirmEnd(false); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not end the plan'); }
    finally { setEnding(false); }
  }

  const plan = data.data?.plan;
  return (
    <Screen title="Profile" back="/">
      <Notice>{data.error?.message ?? error}</Notice>
      {data.loading && !data.data ? <Loading /> : data.data && (
        <>
          <Details profile={data.data.profile} onSaved={(p) => data.setData({ ...data.data!, profile: p })} />

          <Panel>
            <Label>Appearance</Label>
            <Segmented label="Theme" value={theme} onChange={setTheme} options={[
              { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }, { value: 'system', label: 'Same as phone' },
            ]} />
          </Panel>

          <AlertSettings />

          <Panel>
            <Label>Survival plan</Label>
            {plan ? (
              <>
                <Row left="Money" right={`${ksh(plan.totals.fundingCents)} · ${FUNDING_LABELS[plan.funding.source]}`} />
                <Row left="Runs" right={`${shortDay(plan.startDate)} – ${shortDay(plan.endDate)}`} />
                <Row left="Daily limit when created" right={ksh(plan.dailyLimitCents)} last />
                {confirmEnd ? (
                  <div className="mt-3 rounded-xl border border-overspend/30 p-3">
                    <p className="text-sm">End this plan now? Your entries stay. You can then record new funding and start a new plan.</p>
                    <div className="mt-3 flex gap-2">
                      <button className="btn-danger flex-1" disabled={ending} onClick={() => void endPlan(plan.id)}>{ending ? 'Ending…' : 'End plan'}</button>
                      <button className="btn-ghost flex-1" onClick={() => setConfirmEnd(false)}>Keep it</button>
                    </div>
                  </div>
                ) : (
                  <button className="btn-ghost mt-3 w-full" onClick={() => setConfirmEnd(true)}>End this plan</button>
                )}
              </>
            ) : (
              <>
                <p className="text-ink-soft">No plan running.</p>
                <Link to="/plan/new" className="btn-primary mt-3 w-full">Record funding</Link>
              </>
            )}
          </Panel>

          <Panel>
            <Link to="/expenses" className="flex min-h-[44px] items-center justify-between border-b border-line">Everything you have added <span aria-hidden>›</span></Link>
            <Link to="/help" className="flex min-h-[44px] items-center justify-between">Help from PesaFlex support <span aria-hidden>›</span></Link>
          </Panel>

          <Privacy onDeleted={() => nav('/login', { replace: true })} />

          <button className="btn-ghost w-full !min-h-[50px] text-base" onClick={() => {
            const waiting = queued().length;
            if (waiting && !window.confirm(`${waiting} offline ${waiting === 1 ? 'entry has' : 'entries have'} not uploaded yet and will be lost if you sign out. Sign out anyway?`)) return;
            void logout().then(() => nav('/login', { replace: true }));
          }}>Sign out</button>
          <p className="mt-4 text-center text-xs text-ink-faint">Member since {new Date(data.data.profile.createdAt).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}</p>
        </>
      )}
    </Screen>
  );
}

function Details({ profile, onSaved }: { profile: ProfileT; onSaved: (p: ProfileT) => void }) {
  const [name, setName] = useState(profile.fullName);
  const [phone, setPhone] = useState(profile.phone ?? '');
  const [uni, setUni] = useState(profile.university ?? '');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const { user, setSignedIn } = useAuth();
  const ids = { name: useId(), phone: useId(), uni: useId() };
  useEffect(() => { setName(profile.fullName); setPhone(profile.phone ?? ''); setUni(profile.university ?? ''); }, [profile]);
  const changed = name.trim() !== profile.fullName || phone.trim() !== (profile.phone ?? '') || uni.trim() !== (profile.university ?? '');

  async function save() {
    setBusy(true); setFields({}); setMsg('');
    try {
      const p = await pf.updateProfile({ fullName: name.trim(), phone: phone.trim() || null, university: uni.trim() || null });
      onSaved(p); setMsg('Saved'); if (user) setSignedIn({ ...user, fullName: p.fullName });
    } catch (e) {
      if (e instanceof ApiError && e.details) setFields(Object.fromEntries(e.details.map((d) => [d.path, d.message])));
      else setMsg(e instanceof Error ? e.message : 'Could not save');
    } finally { setBusy(false); }
  }

  return (
    <Panel>
      <Label>Your details</Label>
      <form onSubmit={(e) => { e.preventDefault(); void save(); }} noValidate>
        <Field label="Full name" htmlFor={ids.name} error={fields.fullName}>
          <input id={ids.name} className="field !py-3 text-base" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Email" htmlFor="email-ro" hint="Ask support to change your email.">
          <input id="email-ro" className="field !py-3 text-base opacity-70" value={profile.email} readOnly />
        </Field>
        <Field label="M-Pesa phone (optional)" htmlFor={ids.phone} error={fields.phone}>
          <input id={ids.phone} className="field !py-3 text-base" inputMode="tel" autoComplete="tel" placeholder="0712 345 678" value={phone} onChange={(e) => setPhone(e.target.value)} />
        </Field>
        <Field label="University or college (optional)" htmlFor={ids.uni} error={fields.university}>
          <input id={ids.uni} className="field !py-3 text-base" placeholder="University of Nairobi" value={uni} onChange={(e) => setUni(e.target.value)} />
        </Field>
        <div className="flex items-center gap-3">
          <button className="btn-primary" disabled={busy || !changed}>{busy ? 'Saving…' : 'Save details'}</button>
          {msg && <span role="status" className="text-sm text-ink-soft">{msg}</span>}
        </div>
      </form>
    </Panel>
  );
}

/** FR2: how PesaFlex reaches the student outside the app, and when it stays quiet. */
function AlertSettings() {
  const prefs = useAsync(() => pf.alertPrefs(), []);
  const [channels, setChannels] = useState<AlertChannel[]>([]);
  const [quiet, setQuiet] = useState(false);
  const [start, setStart] = useState('22:00');
  const [end, setEnd] = useState('07:00');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const ids = { s: useId(), e: useId() };
  useEffect(() => {
    const p = prefs.data?.preferences;
    if (!p) return;
    setChannels(p.alertChannels); setQuiet(!!p.quietStart); if (p.quietStart) setStart(p.quietStart); if (p.quietEnd) setEnd(p.quietEnd);
  }, [prefs.data]);
  if (!prefs.data) return null;
  const av = prefs.data.available;
  const toggle = (c: AlertChannel) => setChannels((x) => (x.includes(c) ? x.filter((y) => y !== c) : [...x, c]));

  async function enablePush() {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) throw new Error('This browser cannot show notifications. On iPhone, add PesaFlex to your Home Screen first.');
    if ((await Notification.requestPermission()) !== 'granted') throw new Error('Notifications are blocked for PesaFlex in your phone settings.');
    const key = await pf.pushKey();
    if (!key) throw new Error('Push notifications are not set up on the server yet.');
    const reg = await navigator.serviceWorker.ready;
    const raw = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (key.length % 4)) % 4)), (c) => c.charCodeAt(0));
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw });
    await pf.pushSubscribe(sub.toJSON());
  }
  async function save() {
    setBusy(true); setMsg('');
    try {
      if (channels.includes('push') && !prefs.data!.preferences.alertChannels.includes('push')) await enablePush();
      await pf.saveAlertPrefs({ alertChannels: channels, quietStart: quiet ? start : null, quietEnd: quiet ? end : null });
      setMsg('Saved'); void prefs.reload();
    } catch (e) { setMsg((e as Error).message); } finally { setBusy(false); }
  }
  const opts: [AlertChannel, string, boolean, string | null][] = [
    ['push', 'Push notifications', av.push, av.push ? null : 'not set up on the server yet'],
    ['sms', 'SMS', av.hasPhone, av.hasPhone ? (av.sms ? null : 'sent once the SMS service is connected') : 'add your phone number above first'],
    ['email', 'E-mail', true, null],
  ];
  return (
    <Panel>
      <Label>Alerts</Label>
      <p className="mb-2 text-sm text-ink-soft">Alerts always appear in the app. Choose where else to get them.</p>
      {opts.map(([c, label, ok, note]) => (
        <label key={c} className={`flex min-h-[44px] items-center justify-between gap-3 border-b border-line ${ok ? '' : 'opacity-60'}`}>
          <span>{label}{note && <span className="block text-xs text-ink-faint">{note}</span>}</span>
          <input type="checkbox" className="h-5 w-5 accent-[rgb(var(--primary))]" disabled={!ok && !channels.includes(c)} checked={channels.includes(c)} onChange={() => toggle(c)} />
        </label>
      ))}
      <label className="flex min-h-[44px] items-center justify-between gap-3">
        <span>Quiet hours<span className="block text-xs text-ink-faint">Push, SMS and e-mail wait until they end</span></span>
        <input type="checkbox" className="h-5 w-5 accent-[rgb(var(--primary))]" checked={quiet} onChange={(e) => setQuiet(e.target.checked)} />
      </label>
      {quiet && (
        <div className="mb-2 grid grid-cols-2 gap-3">
          <Field label="From" htmlFor={ids.s}><input id={ids.s} type="time" className="field !py-2.5" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
          <Field label="Until" htmlFor={ids.e}><input id={ids.e} type="time" className="field !py-2.5" value={end} onChange={(e) => setEnd(e.target.value)} /></Field>
        </div>
      )}
      <div className="mt-2 flex items-center gap-3">
        <button className="btn-primary" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save alerts'}</button>
        {msg && <span role="status" className="text-sm text-ink-soft">{msg}</span>}
      </div>
    </Panel>
  );
}

/** NFR4: the student's rights over their data (Kenya Data Protection Act, 2019). */
function Privacy({ onDeleted }: { onDeleted: () => void }) {
  const [open, setOpen] = useState(false);
  const [pw, setPw] = useState('');
  const [typed, setTyped] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const id = useId(); const id2 = useId();
  async function del() {
    setBusy(true); setErr('');
    try { await pf.deleteAccount(pw); forgetEverything(); onDeleted(); window.location.reload(); }
    catch (e) { setErr((e as Error).message); setBusy(false); }
  }
  return (
    <Panel>
      <Label>Your data</Label>
      <p className="mb-3 text-sm text-ink-soft">PesaFlex never asks for your M-PESA PIN, bank or card details. Receipt photos are stored encrypted.</p>
      <button className="btn-ghost w-full" onClick={() => void download('/api/student/export').catch((e) => setErr((e as Error).message))}>Download all my data (JSON)</button>
      {!open ? (
        <button className="mt-3 w-full text-sm text-overspend underline underline-offset-4" onClick={() => setOpen(true)}>Delete my account</button>
      ) : (
        <div className="mt-3 rounded-xl border border-overspend/30 p-3">
          <p className="text-sm">This erases your name, e-mail, phone, university and receipt photos, and you can no longer sign in. Your money records stay only as anonymous figures. This cannot be undone.</p>
          <Field label="Your password" htmlFor={id}><input id={id} type="password" autoComplete="current-password" className="field" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
          <Field label="Type DELETE to confirm" htmlFor={id2}><input id={id2} className="field" value={typed} onChange={(e) => setTyped(e.target.value)} autoCapitalize="characters" /></Field>
          <div className="grid grid-cols-2 gap-2">
            <button className="btn-ghost" onClick={() => setOpen(false)}>Keep my account</button>
            <button className="btn-danger" disabled={busy || !pw || typed !== 'DELETE'} onClick={() => void del()}>{busy ? 'Deleting…' : 'Delete account'}</button>
          </div>
        </div>
      )}
      {err && <p role="alert" className="mt-2 text-sm text-overspend">{err}</p>}
    </Panel>
  );
}
