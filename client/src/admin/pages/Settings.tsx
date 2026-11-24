import { useEffect, useState, type ReactNode } from 'react';
import type { SettingsResponse } from '@shared/admin';
import { RESOURCE_LABELS, RESOURCE_TYPES, resourceInput, type ResourceType, type SupportResource } from '@shared/planning';
import { categoryInput, tipInput, type Category, type Tip } from '@shared/schemas';
import { SENSITIVE_SETTINGS, settingsSchemas, type Settings as S, type SettingsKey } from '@shared/settings';
import { api, ApiError } from '../../lib/api';
import { date, dateTime, kes, toCents } from '../../lib/format';
import { useAsync } from '../../lib/useAsync';
import { useAdmin } from '../session';
import { Badge, Card, ConfirmAction, ErrorBox, Page, Tabs, useToast, useUrlFilters } from '../ui';

const IMPACT: Partial<Record<SettingsKey, string>> = {
  accounts: 'Changes to sign-up, password and session rules apply to every student and staff member from their next request.',
  transactions: 'The new limits apply to every student straight away.',
  maintenance: 'While maintenance mode is on, students cannot sign in or use the app. Staff are not affected.',
  lending: 'The new loan rules apply to every request made from now on. Loans already approved keep their terms.',
  planning: 'New survival plans use these numbers straight away. Plans already running keep the buffer they were created with; alerts use the new thresholds.',
};

function Row({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="grid gap-2 border-b border-line py-4 last:border-0 sm:grid-cols-[minmax(0,1fr)_minmax(0,320px)] sm:items-center">
      <div><p className="font-semibold text-ink">{label}</p>{hint && <p className="mt-0.5 text-sm text-ink-soft">{hint}</p>}</div>
      <div>{children}</div>
    </div>
  );
}
function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}
      className={`relative h-7 w-12 rounded-full transition-colors disabled:opacity-50 ${checked ? 'bg-leaf' : 'bg-line'}`}>
      <span className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-all ${checked ? 'left-6' : 'left-1'}`} />
    </button>
  );
}
const NumberInput = ({ value, onChange, min, max, suffix, disabled, label }: { value: number; onChange: (n: number) => void; min: number; max: number; suffix?: string; disabled?: boolean; label: string }) => (
  <div className="flex items-center gap-2">
    <input type="number" aria-label={label} className="field num !w-32" min={min} max={max} value={value} disabled={disabled} onChange={(e) => onChange(Number(e.target.value))} />
    {suffix && <span className="text-sm text-ink-soft">{suffix}</span>}
  </div>
);

export default function Settings() {
  const { can } = useAdmin();
  const toast = useToast();
  const [f, set] = useUrlFilters({ tab: 'platform' });
  const { data, error, reload, setData } = useAsync(() => api.get<SettingsResponse>('/api/admin/settings'), []);
  const [draft, setDraft] = useState<S | null>(null);
  const [confirming, setConfirming] = useState<SettingsKey | null>(null);
  const [errs, setErrs] = useState<string | null>(null);
  useEffect(() => { if (data) setDraft(structuredClone(data.settings)); }, [data]);
  const ro = !can('settings.manage');
  const tab = f.tab as SettingsKey | 'currency' | 'content';

  function patch<K extends SettingsKey>(k: K, p: Partial<S[K]>) { setDraft((d) => (d ? { ...d, [k]: { ...d[k], ...p } } : d)); }
  const dirty = (k: SettingsKey) => !!data && !!draft && JSON.stringify(data.settings[k]) !== JSON.stringify(draft[k]);

  async function save(k: SettingsKey, confirmed = false) {
    if (!draft) return;
    setErrs(null);
    const check = settingsSchemas[k].safeParse(draft[k]);
    if (!check.success) { setErrs(check.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')); return; }
    if (SENSITIVE_SETTINGS.includes(k) && !confirmed) { setConfirming(k); return; }
    try {
      const r = await api.put<{ settings: S }>(`/api/admin/settings/${k}`, { value: check.data, confirm: confirmed || undefined });
      setData((d) => (d ? { ...d, settings: r.settings } : d)); reload(); toast('Settings saved');
    } catch (e) { setErrs(e instanceof ApiError ? [e.message, ...(e.details ?? []).map((x) => `${x.path}: ${x.message}`)].join(' · ') : 'Could not save'); }
  }

  const SaveBar = ({ k }: { k: SettingsKey }) => ro ? (
    <p className="mt-4 text-sm text-ink-faint">Only super administrators can change these settings.</p>
  ) : (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
      <p className="text-xs text-ink-faint">{data?.updated[k] ? `Last changed ${dateTime(data.updated[k]!.at)} by ${data.updated[k]!.by ?? 'unknown'}` : 'Using the default values'}</p>
      <div className="flex gap-2">
        <button className="btn-ghost" disabled={!dirty(k)} onClick={() => data && setDraft((d) => d && { ...d, [k]: structuredClone(data.settings[k]) })}>Discard</button>
        <button className="btn-primary" disabled={!dirty(k)} onClick={() => void save(k)}>Save changes</button>
      </div>
    </div>
  );

  return (
    <Page eyebrow="Platform" title="System settings" description={ro ? 'You can view these settings. Changing them needs a super administrator.' : 'Changes are recorded in the audit log with the old and new values.'}>
      <ErrorBox error={error} onRetry={reload} />
      <div className="mb-4">
        <Tabs label="Settings sections" value={tab} onChange={(t) => { setErrs(null); set({ tab: t }); }} items={[
          { value: 'platform', label: 'Platform' }, { value: 'accounts', label: 'Accounts and security' }, { value: 'transactions', label: 'Transactions' },
          { value: 'planning', label: 'Survival plans' }, { value: 'lending', label: 'Peer loans' }, { value: 'maintenance', label: 'Maintenance' }, { value: 'currency', label: 'Currency' },
          ...(can('content.manage') ? [{ value: 'content' as const, label: 'Categories, tips and support' }] : []),
        ]} />
      </div>
      {errs && <p role="alert" className="mb-4 rounded-xl bg-overspend-soft px-4 py-3 text-sm text-overspend">{errs}</p>}
      {draft && data && (
        <>
          {tab === 'platform' && (
            <Card>
              <Row label="Support email" hint="Shown to students on the sign-in and help pages.">
                <input type="email" className="field" disabled={ro} value={draft.platform.supportEmail} onChange={(e) => patch('platform', { supportEmail: e.target.value })} />
              </Row>
              <Row label="Support phone" hint="Optional.">
                <input className="field" disabled={ro} value={draft.platform.supportPhone} placeholder="+254 700 000 000" onChange={(e) => patch('platform', { supportPhone: e.target.value })} />
              </Row>
              <Row label="Announcement" hint="A short message shown at the top of the student app. Leave empty to hide it.">
                <textarea className="field" rows={2} maxLength={200} disabled={ro} value={draft.platform.announcement} onChange={(e) => patch('platform', { announcement: e.target.value })} />
              </Row>
              <div className="mt-2 rounded-xl bg-sunken p-4 text-sm">
                <p className="font-semibold text-heading">Server configuration</p>
                <ul className="mt-2 space-y-1.5 text-ink-soft">
                  <li className="flex items-center gap-2"><Badge tone={data.environment.emailConfigured ? 'green' : 'amber'}>{data.environment.emailConfigured ? 'Connected' : 'Not set up'}</Badge> Email delivery (SMTP_URL). Needed for password resets, invites and alert emails.</li>
                  <li className="flex items-center gap-2"><Badge tone={data.environment.mpesaMode === 'production' ? 'green' : data.environment.mpesaMode === 'off' ? 'neutral' : 'amber'}>{({ production: 'Live', sandbox: 'Sandbox', simulate: 'Simulation', off: 'Off' } as const)[data.environment.mpesaMode]}</Badge> M-Pesa Daraja (DARAJA_MODE). Group contributions, loan payouts and repayments.{data.environment.mpesaMode === 'simulate' ? ' No real money moves.' : ''}</li>
                  <li className="flex items-center gap-2"><Badge tone={data.environment.adminIpAllowlist ? 'green' : 'neutral'}>{data.environment.adminIpAllowlist ? 'On' : 'Off'}</Badge> Admin network allow-list (ADMIN_IP_ALLOWLIST).</li>
                </ul>
                <p className="mt-2 text-xs text-ink-faint">These come from the server environment, not this page, so secrets never pass through the browser.</p>
              </div>
              <SaveBar k="platform" />
            </Card>
          )}
          {tab === 'accounts' && (
            <Card>
              <Row label="New student sign-ups" hint="Turn off to pause registrations, for example during an incident.">
                <Toggle label="Allow sign-ups" checked={draft.accounts.registrationOpen} disabled={ro} onChange={(v) => patch('accounts', { registrationOpen: v })} />
              </Row>
              <Row label="Minimum password length" hint="For students. Staff passwords always need at least 12 characters.">
                <NumberInput label="Minimum password length" value={draft.accounts.passwordMinLength} min={10} max={64} suffix="characters" disabled={ro} onChange={(n) => patch('accounts', { passwordMinLength: n })} />
              </Row>
              <Row label="Lock after failed sign-ins" hint="The account is locked and flagged for review.">
                <NumberInput label="Failed sign-ins before lock" value={draft.accounts.maxFailedLogins} min={3} max={10} suffix="attempts" disabled={ro} onChange={(n) => patch('accounts', { maxFailedLogins: n })} />
              </Row>
              <Row label="Lock duration">
                <NumberInput label="Lock duration" value={draft.accounts.lockoutMinutes} min={5} max={1440} suffix="minutes" disabled={ro} onChange={(n) => patch('accounts', { lockoutMinutes: n })} />
              </Row>
              <Row label="Student idle sign-out" hint="How long the student app stays signed in without use. 10,080 minutes is 7 days.">
                <NumberInput label="Student idle sign-out" value={draft.accounts.studentIdleMinutes} min={15} max={43200} suffix="minutes" disabled={ro} onChange={(n) => patch('accounts', { studentIdleMinutes: n })} />
              </Row>
              <Row label="Staff idle sign-out" hint="Staff sessions also end when the browser closes, and after 12 hours in any case.">
                <NumberInput label="Staff idle sign-out" value={draft.accounts.staffIdleMinutes} min={5} max={60} suffix="minutes" disabled={ro} onChange={(n) => patch('accounts', { staffIdleMinutes: n })} />
              </Row>
              <SaveBar k="accounts" />
            </Card>
          )}
          {tab === 'transactions' && (
            <Card>
              <Row label="Largest single entry" hint={<>A student cannot record one transaction above this amount. Currently {kes(data.settings.transactions.maxEntryCents)}.</>}>
                <div className="flex items-center gap-2">
                  <span className="text-sm text-ink-soft">KSh</span>
                  <input className="field num !w-40" disabled={ro} inputMode="decimal" defaultValue={String(draft.transactions.maxEntryCents / 100)}
                    onChange={(e) => { const c = toCents(e.target.value); if (c !== null) patch('transactions', { maxEntryCents: c }); }} />
                </div>
              </Row>
              <Row label="M-Pesa SMS import" hint="Lets students paste an M-Pesa confirmation message to fill in a transaction.">
                <Toggle label="M-Pesa SMS import" checked={draft.transactions.mpesaImportEnabled} disabled={ro} onChange={(v) => patch('transactions', { mpesaImportEnabled: v })} />
              </Row>
              <SaveBar k="transactions" />
            </Card>
          )}
          {tab === 'planning' && (
            <Card>
              <Row label="Emergency buffer" hint="Share of the money left after essentials that a new plan keeps aside and does not count as spending money.">
                <NumberInput label="Emergency buffer" value={draft.planning.bufferPercent} min={0} max={30} suffix="%" disabled={ro} onChange={(n) => patch('planning', { bufferPercent: n })} />
              </Row>
              <Row label="Overspend warning" hint="Warn a student when this share of the current week's money is used.">
                <NumberInput label="Overspend warning" value={draft.planning.overspendWarningPercent} min={50} max={100} suffix="% of the week" disabled={ro} onChange={(n) => patch('planning', { overspendWarningPercent: n })} />
              </Row>
              <Row label="Low money alert" hint="Alert, and point the student to support, when money at the current pace runs out within this many days.">
                <NumberInput label="Low money alert" value={draft.planning.criticalRunwayDays} min={1} max={30} suffix="days" disabled={ro} onChange={(n) => patch('planning', { criticalRunwayDays: n })} />
              </Row>
              <Row label="Essential due reminder" hint="Remind a student about an unpaid essential this many days before it is due.">
                <NumberInput label="Essential due reminder" value={draft.planning.essentialDueDays} min={1} max={14} suffix="days before" disabled={ro} onChange={(n) => patch('planning', { essentialDueDays: n })} />
              </Row>
              <SaveBar k="planning" />
            </Card>
          )}
          {tab === 'lending' && (
            <Card>
              <Row label="Peer loans" hint="Members of a savings group can borrow from the group's pool, with the group's approval.">
                <Toggle label="Peer loans" checked={draft.lending.enabled} disabled={ro} onChange={(v) => patch('lending', { enabled: v })} />
              </Row>
              <Row label="Limit per member" hint="A member can borrow up to this many times what they have contributed to the group.">
                <NumberInput label="Limit multiplier" value={draft.lending.limitMultiplier} min={1} max={5} suffix="x contributions" disabled={ro} onChange={(n) => patch('lending', { limitMultiplier: n })} />
              </Row>
              <Row label="Largest loan" hint={<>The most any one loan can be. Currently {kes(data.settings.lending.maxLoanCents)}.</>}>
                <div className="flex items-center gap-2">
                  <span className="text-sm text-ink-soft">KSh</span>
                  <input className="field num !w-40" disabled={ro} inputMode="numeric" defaultValue={String(draft.lending.maxLoanCents / 100)}
                    onChange={(e) => { const c = toCents(e.target.value); if (c !== null) patch('lending', { maxLoanCents: c }); }} />
                </div>
              </Row>
              <Row label="Group exposure" hint="At most this share of everything a group has contributed may be out on loan at once.">
                <NumberInput label="Group exposure" value={draft.lending.maxGroupExposurePercent} min={10} max={90} suffix="% of contributions" disabled={ro} onChange={(n) => patch('lending', { maxGroupExposurePercent: n })} />
              </Row>
              <Row label="Affordability" hint="Repayments due inside the borrower's survival plan may use at most this share of their flexible money left.">
                <NumberInput label="Affordability" value={draft.lending.affordabilityPercent} min={5} max={80} suffix="% of flexible money" disabled={ro} onChange={(n) => patch('lending', { affordabilityPercent: n })} />
              </Row>
              <Row label="Repayment">
                <div className="flex flex-wrap items-center gap-3">
                  <NumberInput label="Most instalments" value={draft.lending.maxInstalments} min={1} max={6} suffix="instalments" disabled={ro} onChange={(n) => patch('lending', { maxInstalments: n })} />
                  <NumberInput label="Repay within days" value={draft.lending.maxRepayDays} min={7} max={180} suffix="days" disabled={ro} onChange={(n) => patch('lending', { maxRepayDays: n })} />
                </div>
              </Row>
              <p className="mt-2 rounded-xl bg-sunken p-3 text-xs text-ink-soft">Loans carry no interest: a group may set a flat fee of up to 10%. Before lending real money, review the rules against Kenya's digital credit regulations (NFR11).</p>
              <SaveBar k="lending" />
            </Card>
          )}
          {tab === 'maintenance' && (
            <Card>
              {data.settings.maintenance.enabled && <p className="mb-2 rounded-xl bg-overspend-soft px-4 py-3 text-sm font-semibold text-overspend">Maintenance mode is ON. Students cannot use PesaFlex right now.</p>}
              <Row label="Maintenance mode" hint="Students see the message below instead of the app. Staff can keep working.">
                <Toggle label="Maintenance mode" checked={draft.maintenance.enabled} disabled={ro} onChange={(v) => patch('maintenance', { enabled: v })} />
              </Row>
              <Row label="Message to students">
                <textarea className="field" rows={3} maxLength={240} disabled={ro} value={draft.maintenance.message} onChange={(e) => patch('maintenance', { message: e.target.value })} />
              </Row>
              <SaveBar k="maintenance" />
            </Card>
          )}
          {tab === 'currency' && (
            <Card>
              <Row label="Supported currencies" hint="The student app records and plans in Kenyan shillings only. Adding currencies would need conversion support in the app first, so this is not a switch here.">
                <ul>{data.currencies.map((c) => <li key={c.code} className="flex items-center gap-2"><Badge tone="green">{c.code}</Badge> {c.name} <span className="num text-ink-faint">({c.symbol})</span></li>)}</ul>
              </Row>
              <Row label="Default currency"><span className="num">KES</span></Row>
            </Card>
          )}
        </>
      )}
      {tab === 'content' && can('content.manage') && <Content />}
      {confirming && (
        <ConfirmAction title="Apply this change?" confirmLabel="Apply change" requireReason={false} danger={confirming === 'maintenance' && !!draft?.maintenance.enabled}
          description={IMPACT[confirming]} onClose={() => setConfirming(null)} onConfirm={async () => { await save(confirming, true); }} />
      )}
    </Page>
  );
}

function Content() {
  const toast = useToast();
  const cats = useAsync(() => api.get<{ categories: Category[] }>('/api/admin/content/categories'), []);
  const tips = useAsync(() => api.get<{ tips: Tip[] }>('/api/admin/content/tips'), []);
  const [name, setName] = useState('');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const fail = (e: unknown) => toast(e instanceof ApiError ? e.message : 'Something went wrong', 'err');

  async function addCategory() {
    const c = categoryInput.safeParse({ name, sortOrder: ((cats.data?.categories.length ?? 0) + 1) * 10 });
    if (!c.success) return toast(c.error.issues[0]?.message ?? 'Invalid name', 'err');
    try { await api.post('/api/admin/content/categories', c.data); setName(''); cats.reload(); toast('Category added'); } catch (e) { fail(e); }
  }
  async function addTip(publish: boolean) {
    const t = tipInput.safeParse({ title, body, isPublished: publish });
    if (!t.success) return toast(`${t.error.issues[0]?.path[0] === 'title' ? 'Title' : 'Tip'}: ${t.error.issues[0]?.message}`, 'err');
    try { await api.post('/api/admin/content/tips', t.data); setTitle(''); setBody(''); tips.reload(); toast(publish ? 'Tip published' : 'Draft saved'); } catch (e) { fail(e); }
  }

  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Card title="Default budget categories" aside={<span className="eyebrow">In every student plan</span>}>
        <p className="mb-2 text-sm text-ink-soft">Tap the type to switch a category between essential (rent, fees) and day-to-day spending.</p>
        <ul className="divide-y divide-line">
          {cats.data?.categories.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-3 py-2.5">
              <div><p className={`font-semibold ${c.isActive ? '' : 'text-ink-faint line-through'}`}>{c.name}</p><p className="num text-[11px] text-ink-faint">{c.slug}</p></div>
              <div className="flex shrink-0 items-center gap-1.5">
              <button title="Essentials can be protected in a survival plan; day-to-day categories are spending money" className="btn-ghost !min-h-[32px] !px-3 !py-1 text-xs"
                onClick={() => void api.patch(`/api/admin/content/categories/${c.id}`, { kind: c.kind === 'essential' ? 'flexible' : 'essential' }).then(() => { cats.reload(); toast(c.kind === 'essential' ? 'Now a day-to-day category' : 'Now an essential'); }).catch(fail)}>
                {c.kind === 'essential' ? 'Essential' : 'Day-to-day'}
              </button>
              <button className="btn-ghost !min-h-[32px] !px-3 !py-1 text-xs" onClick={() => void api.patch(`/api/admin/content/categories/${c.id}`, { isActive: !c.isActive }).then(() => { cats.reload(); toast(c.isActive ? 'Hidden from students' : 'Shown to students'); }).catch(fail)}>
                {c.isActive ? 'Hide' : 'Show'}
              </button>
              </div>
            </li>
          ))}
        </ul>
        <form className="mt-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); void addCategory(); }}>
          <label htmlFor="newcat" className="sr-only">New category</label>
          <input id="newcat" className="field" placeholder="e.g. Laundry & Soap" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
          <button className="btn-primary shrink-0" disabled={!name.trim()}>Add</button>
        </form>
      </Card>
      <Card title="Money tips and resources">
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void addTip(true); }}>
          <label htmlFor="tt" className="sr-only">Title</label>
          <input id="tt" className="field" placeholder="Title" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
          <label htmlFor="tb" className="sr-only">Tip</label>
          <textarea id="tb" className="field" rows={3} placeholder="Plain text. Shown to students as written." value={body} maxLength={2000} onChange={(e) => setBody(e.target.value)} />
          <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={() => void addTip(false)}>Save draft</button><button className="btn-primary">Publish</button></div>
        </form>
        <ul className="mt-4 divide-y divide-line">
          {tips.data?.tips.map((t) => (
            <li key={t.id} className="flex items-start justify-between gap-3 py-3">
              <div className="min-w-0"><p className="font-semibold">{t.title}</p><p className="line-clamp-2 text-sm text-ink-soft">{t.body}</p>
                <p className="mt-1 text-[11px] text-ink-faint">{t.isPublished ? 'Published' : 'Draft'} · {date(t.updatedAt)}</p></div>
              <div className="flex shrink-0 gap-1.5">
                <button className="btn-ghost !min-h-[32px] !px-3 !py-1 text-xs" onClick={() => void api.patch(`/api/admin/content/tips/${t.id}`, { isPublished: !t.isPublished }).then(() => tips.reload()).catch(fail)}>{t.isPublished ? 'Unpublish' : 'Publish'}</button>
                <button className="btn-danger !min-h-[32px] !px-3 !py-1 text-xs" onClick={() => { if (window.confirm(`Delete "${t.title}"?`)) void api.del(`/api/admin/content/tips/${t.id}`).then(() => tips.reload()).catch(fail); }}>Delete</button>
              </div>
            </li>
          ))}
        </ul>
      </Card>
      <Resources />
    </div>
  );
}

/** The support directory students see under Support (and when their money runs low). */
function Resources() {
  const toast = useToast();
  const list = useAsync(() => api.get<{ resources: SupportResource[] }>('/api/admin/content/resources'), []);
  const blank = { name: '', type: 'FOOD_SUPPORT' as ResourceType, institution: '', contact: '', lat: '', lng: '' };
  const [f, setF] = useState(blank);
  const fail = (e: unknown) => toast(e instanceof ApiError ? e.message : 'Something went wrong', 'err');

  async function add() {
    const num = (v: string) => (v.trim() === '' ? null : Number(v));
    const r = resourceInput.safeParse({ name: f.name, type: f.type, institution: f.institution, contact: f.contact.trim() || null, latitude: num(f.lat), longitude: num(f.lng) });
    if (!r.success) return toast(`${String(r.error.issues[0]?.path[0] ?? '')}: ${r.error.issues[0]?.message}`, 'err');
    try { await api.post('/api/admin/content/resources', r.data); setF(blank); list.reload(); toast('Added to the support directory'); } catch (e) { fail(e); }
  }

  return (
    <Card title="Support directory" aside={<span className="eyebrow">Shown under Support</span>} className="xl:col-span-2">
      <ul className="divide-y divide-line">
        {list.data?.resources.map((r) => (
          <li key={r.id} className="flex items-center justify-between gap-3 py-2.5">
            <div className="min-w-0">
              <p className={`font-semibold ${r.isActive ? '' : 'text-ink-faint line-through'}`}>{r.name}</p>
              <p className="text-xs text-ink-soft">{RESOURCE_LABELS[r.type]} · {r.institution}{r.contact ? ` · ${r.contact}` : ''}{r.latitude === null ? ' · no map pin' : ''}</p>
            </div>
            <button className="btn-ghost !min-h-[32px] shrink-0 !px-3 !py-1 text-xs" onClick={() => void api.patch(`/api/admin/content/resources/${r.id}`, { isActive: !r.isActive }).then(() => { list.reload(); toast(r.isActive ? 'Hidden from students' : 'Shown to students'); }).catch(fail)}>
              {r.isActive ? 'Hide' : 'Show'}
            </button>
          </li>
        ))}
      </ul>
      <form className="mt-4 grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void add(); }}>
        <label className="sr-only" htmlFor="rs-name">Name</label>
        <input id="rs-name" className="field" placeholder="Name, e.g. Campus food bank" maxLength={120} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <label className="sr-only" htmlFor="rs-type">Type</label>
        <select id="rs-type" className="field" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value as ResourceType })}>
          {RESOURCE_TYPES.map((t) => <option key={t} value={t}>{RESOURCE_LABELS[t]}</option>)}
        </select>
        <label className="sr-only" htmlFor="rs-inst">Institution</label>
        <input id="rs-inst" className="field" placeholder="Institution, e.g. University of Nairobi" maxLength={120} value={f.institution} onChange={(e) => setF({ ...f, institution: e.target.value })} />
        <label className="sr-only" htmlFor="rs-contact">Contact</label>
        <input id="rs-contact" className="field" placeholder="Phone, email or website (optional)" maxLength={120} value={f.contact} onChange={(e) => setF({ ...f, contact: e.target.value })} />
        <label className="sr-only" htmlFor="rs-lat">Latitude</label>
        <input id="rs-lat" className="field num" inputMode="decimal" placeholder="Latitude (optional), e.g. -1.2796" value={f.lat} onChange={(e) => setF({ ...f, lat: e.target.value })} />
        <label className="sr-only" htmlFor="rs-lng">Longitude</label>
        <input id="rs-lng" className="field num" inputMode="decimal" placeholder="Longitude (optional), e.g. 36.8163" value={f.lng} onChange={(e) => setF({ ...f, lng: e.target.value })} />
        <div className="flex justify-end sm:col-span-2"><button className="btn-primary" disabled={!f.name.trim() || !f.institution.trim()}>Add to directory</button></div>
      </form>
    </Card>
  );
}
