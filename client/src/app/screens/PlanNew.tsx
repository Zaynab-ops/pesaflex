import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { GroupSummary } from '@shared/groups';
import { FUNDING_LABELS, FUNDING_SOURCES, type FundingSource, type Goal, type PlanInput, type PlanPreview } from '@shared/planning';
import { ApiError } from '../../lib/api';
import { addDaysIso, ksh, pf, spanDays, todayIso, whole, type StudentCategory } from '../data';
import { AmountBox, Chip, ChipRow, Field, Label, Notice, Panel, Screen, readCents } from '../ui';

interface EssentialRow { key: number; name: string; amount: string; categoryId: string | null; dueDate: string }
/** Common essentials from the wireframes, each tied to the matching PesaFlex category. */
const SUGGESTED: [string, string][] = [
  ['Rent (hostel)', 'hostel-rent'], ['Transport pass', 'fare-matatu'], ['Course materials', 'academic-printing'],
  ['Data bundles', 'airtime-bundles'], ['Food basics', 'groceries'],
];

/** WF-03 (record funding event) then WF-04 (protect essentials and preview the plan). */
export default function PlanNew() {
  const nav = useNavigate();
  const [step, setStep] = useState<0 | 1>(0);
  const [error, setError] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  // WF-03
  const [amount, setAmount] = useState('');
  const [source, setSource] = useState<FundingSource>('HELB_LOAN');
  const [received, setReceived] = useState(todayIso());
  const [periodEnd, setPeriodEnd] = useState('');
  const [note, setNote] = useState('');
  const [fundingId, setFundingId] = useState<string | null>(null);
  // WF-04
  const [categories, setCategories] = useState<StudentCategory[]>([]);
  const [goals, setGoals] = useState<Goal[]>([]);
  const [groups, setGroups] = useState<GroupSummary[]>([]);
  const [rows, setRows] = useState<EssentialRow[]>([]);
  const [reserve, setReserve] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<PlanPreview | null>(null);
  const key = useRef(1);

  useEffect(() => {
    pf.categories().then(setCategories).catch(() => {});
    pf.goals().then(setGoals).catch(() => {});
    pf.groups().then(setGroups).catch(() => {});
  }, []);

  const available = readCents(amount);
  const period = received && periodEnd && periodEnd > received ? spanDays(received, periodEnd) - 1 : null;
  const essentialsTotal = rows.reduce((s, r) => s + (readCents(r.amount) || 0), 0);
  const shortfall = step === 1 && available > 0 && essentialsTotal > available ? essentialsTotal - available : 0;

  const input: PlanInput | null = useMemo(() => fundingId ? {
    fundingId,
    essentials: rows.filter((r) => r.name.trim().length >= 2 && readCents(r.amount) > 0)
      .map((r) => ({ name: r.name.trim(), amountCents: readCents(r.amount), categoryId: r.categoryId, dueDate: r.dueDate || null })),
    goalContributions: Object.entries(reserve).filter(([, v]) => readCents(v) > 0).map(([goalId, v]) => ({ goalId, amountCents: readCents(v) })),
  } : null, [fundingId, rows, reserve]);

  // the server works the plan out again whenever the essentials change (same rules as when it is created)
  useEffect(() => {
    if (step !== 1 || !input || shortfall) return;
    const t = setTimeout(() => {
      pf.previewPlan(input).then((p) => { setPreview(p); setError(''); }).catch((e) => { setPreview(null); setError(e instanceof Error ? e.message : 'Could not work out the plan'); });
    }, 300);
    return () => clearTimeout(t);
  }, [step, input, shortfall]);

  function fail(e: unknown) {
    if (e instanceof ApiError && e.details) setFields(Object.fromEntries(e.details.map((d) => [d.path, d.message])));
    setError(e instanceof Error ? e.message : 'Something went wrong');
  }

  async function toEssentials() {
    setError(''); setFields({});
    if (!(available > 0)) return setFields({ amountCents: 'Enter how much you received' });
    if (!periodEnd) return setFields({ periodEnd: 'Choose the day your next money is due' });
    if (periodEnd <= received) return setFields({ periodEnd: 'Must be after the day you received it' });
    setBusy(true);
    try {
      const body = { source, amountCents: available, receivedOn: received, periodEnd, note: note.trim() };
      const ev = fundingId ? await pf.updateFunding(fundingId, body) : await pf.createFunding(body);
      setFundingId(ev.id); setStep(1); window.scrollTo(0, 0);
    } catch (e) { fail(e); } finally { setBusy(false); }
  }

  async function create() {
    if (!input) return;
    setError(''); setBusy(true);
    try { await pf.createPlan(input); nav('/', { replace: true }); }
    catch (e) { fail(e); setBusy(false); }
  }

  const addRow = (name = '', slug?: string, amount = '') => {
    const cat = slug ? categories.find((c) => c.slug === slug) : undefined;
    setRows((r) => [...r, { key: key.current++, name, amount, categoryId: cat?.id ?? null, dueDate: '' }]);
  };
  // chama contributions due during this period are an essential too (WF-10)
  const days = period ?? 0;
  const chamaCents = groups.reduce((s, g) => s + g.contributionCents * Math.max(1, Math.ceil(days / (g.frequency === 'weekly' ? 7 : 30))), 0);
  const setRow = (k: number, patch: Partial<EssentialRow>) => setRows((r) => r.map((x) => (x.key === k ? { ...x, ...patch } : x)));

  if (step === 0) {
    return (
      <Screen title="New funding event" back="/">
        <Notice>{error}</Notice>
        <form onSubmit={(e) => { e.preventDefault(); void toEssentials(); }} noValidate>
          <AmountBox label="Amount received" value={amount} onChange={setAmount} error={fields.amountCents} autoFocus />
          <Label>Source</Label>
          <ChipRow>{FUNDING_SOURCES.map((s) => <Chip key={s} label={FUNDING_LABELS[s]} selected={source === s} onClick={() => setSource(s)} />)}</ChipRow>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Received on" htmlFor="rcv" error={fields.receivedOn}>
              <input id="rcv" type="date" className="field !py-3 text-base" max={todayIso()} value={received} aria-invalid={!!fields.receivedOn} onChange={(e) => setReceived(e.target.value || todayIso())} />
            </Field>
            <Field label="Must last until" htmlFor="end" error={fields.periodEnd}>
              <input id="end" type="date" className="field !py-3 text-base" min={addDaysIso(todayIso(), 1)} value={periodEnd} aria-invalid={!!fields.periodEnd} onChange={(e) => setPeriodEnd(e.target.value)} />
            </Field>
          </div>
          <Panel variant="highlight">
            <Label>Planning period</Label>
            <p className="font-display text-[34px] font-extrabold leading-tight text-heading">{period ? `${period} days` : '–'}</p>
            <p className="text-ink-soft">until your next expected money</p>
          </Panel>
          <Field label="Note (optional)" htmlFor="note">
            <input id="note" className="field !py-3 text-base" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Semester upkeep" />
          </Field>
          <button className="btn-primary w-full !min-h-[50px] text-base" disabled={busy}>{busy ? 'Saving…' : 'Next: essentials ›'}</button>
        </form>
      </Screen>
    );
  }

  const essentialCats = categories.filter((c) => c.kind === 'essential');
  const unused = SUGGESTED.filter(([n]) => !rows.some((r) => r.name === n));
  return (
    <Screen title="Protect essentials" back={undefined} right={<button className="px-3 text-sm font-semibold underline underline-offset-4" onClick={() => setStep(0)}>Edit funding</button>}>
      {shortfall > 0 ? (
        <Panel variant="bad">
          Your essentials cost {ksh(essentialsTotal)} but you received {ksh(available)}: a shortfall of {ksh(shortfall)}. Remove or lower an essential, or see what help is available.
          <Link to="/support" className="btn-ghost mt-3 w-full">See support options</Link>
        </Panel>
      ) : <Notice>{error}</Notice>}

      <p className="mb-3 text-ink-soft">List what you must pay before anything else. This money is set aside and not counted as spending money.</p>
      <ul className="mb-2 divide-y divide-line border-y border-line">
        {rows.map((r) => (
          <li key={r.key} className="grid grid-cols-[minmax(0,1fr)_118px] gap-2 py-3">
            <label className="sr-only" htmlFor={`n${r.key}`}>Essential</label>
            <input id={`n${r.key}`} className="field !py-2.5 text-base" maxLength={60} value={r.name} placeholder="e.g. Rent (hostel)" onChange={(e) => setRow(r.key, { name: e.target.value })} />
            <label className="sr-only" htmlFor={`a${r.key}`}>Amount for {r.name || 'this essential'}</label>
            <input id={`a${r.key}`} inputMode="decimal" className="field num !py-2.5 text-right text-base font-semibold" placeholder="KES" value={r.amount}
              onChange={(e) => setRow(r.key, { amount: e.target.value.replace(/[^0-9.,]/g, '') })} />
            <div className="col-span-2 flex flex-wrap items-center gap-2 text-sm">
              <label className="sr-only" htmlFor={`c${r.key}`}>Category</label>
              <select id={`c${r.key}`} className="field !w-auto !py-1.5 text-sm" value={r.categoryId ?? ''} onChange={(e) => setRow(r.key, { categoryId: e.target.value || null })}>
                <option value="">No category</option>
                {essentialCats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              <label htmlFor={`d${r.key}`} className="text-ink-soft">Due</label>
              <input id={`d${r.key}`} type="date" className="field !w-auto !py-1.5 text-sm" value={r.dueDate} min={todayIso()} max={periodEnd}
                onChange={(e) => setRow(r.key, { dueDate: e.target.value })} />
              <button className="ml-auto text-overspend underline underline-offset-4" onClick={() => setRows((x) => x.filter((y) => y.key !== r.key))}>Remove</button>
            </div>
          </li>
        ))}
      </ul>
      {unused.length > 0 && <div className="mb-2 flex flex-wrap gap-2">{unused.map(([n, slug]) => <Chip key={n} label={`+ ${n}`} selected={false} onClick={() => addRow(n, slug)} />)}</div>}
      {groups.length > 0 && !rows.some((r) => r.name === 'Chama contributions') && (
        <div className="mb-2"><Chip label={`+ Chama contributions (${ksh(chamaCents)})`} selected={false} onClick={() => addRow('Chama contributions', 'chama-contribution', String(chamaCents / 100))} /></div>
      )}
      <button className="mb-5 text-sm font-semibold text-heading underline underline-offset-4" onClick={() => addRow()}>+ Add essential</button>

      {goals.filter((g) => g.savedCents < g.targetCents).length > 0 && (
        <section className="mb-4">
          <Label>Set aside for goals (optional)</Label>
          {goals.filter((g) => g.savedCents < g.targetCents).map((g) => (
            <div key={g.id} className="flex items-center justify-between gap-3 border-b border-line py-2.5">
              <label htmlFor={`g${g.id}`} className="min-w-0">Goal: {g.name}<span className="block text-xs text-ink-faint">{ksh(g.targetCents - g.savedCents)} still needed</span></label>
              <input id={`g${g.id}`} inputMode="decimal" className="field num !w-28 !py-2 text-right" placeholder="0" value={reserve[g.id] ?? ''}
                onChange={(e) => setReserve((r) => ({ ...r, [g.id]: e.target.value.replace(/[^0-9.,]/g, '') }))} />
            </div>
          ))}
        </section>
      )}

      {preview && !shortfall && (
        <>
          <div className="mb-3 border-y border-line">
            <div className="flex justify-between py-2.5"><span>Essentials</span><span className="num font-semibold">{whole(preview.totals.essentialsCents)}</span></div>
            <div className="flex justify-between border-t border-line py-2.5"><span>Emergency buffer ({preview.bufferPercent}%)</span><span className="num font-semibold">{whole(preview.totals.bufferCents)}</span></div>
            {preview.totals.goalsCents > 0 && <div className="flex justify-between border-t border-line py-2.5"><span>Savings goals</span><span className="num font-semibold">{whole(preview.totals.goalsCents)}</span></div>}
          </div>
          <Panel variant="highlight">
            <div className="grid grid-cols-2 gap-3">
              <div><Label>Flexible money</Label><p className="num text-lg font-semibold text-heading">{ksh(preview.totals.flexibleCents)}</p><p className="text-xs text-ink-soft">over {preview.planningDays} days</p></div>
              <div><Label>Safe to spend / day</Label><p className="font-display text-[34px] font-extrabold leading-none text-heading">{ksh(preview.dailyLimitCents)}</p></div>
            </div>
          </Panel>
        </>
      )}
      <button className="btn-primary w-full !min-h-[50px] text-base" disabled={busy || !preview || shortfall > 0} onClick={() => void create()}>
        {busy ? 'Creating…' : 'Create survival plan'}
      </button>
    </Screen>
  );
}
