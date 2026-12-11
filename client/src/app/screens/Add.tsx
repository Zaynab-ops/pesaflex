import { useEffect, useId, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type { ReceiptScan } from '@shared/groups';
import { QUICK_TAG_LABELS, type MpesaDraft, type QuickTag } from '@shared/schemas';
import { ApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { isNetworkError, queueEntry, readSnapshot, saveSnapshot } from '../../lib/offline';
import { useAsync } from '../../lib/useAsync';
import { addDaysIso, ksh, newRef, pf, shortDay, todayIso, type StudentCategory } from '../data';
import { useUnreadAlerts } from '../Shell';
import { AmountBox, Chip, ChipRow, Field, Icon, Label, Notice, Panel, Row, Screen, Segmented, readCents } from '../ui';

type Mode = 'manual' | 'sms' | 'receipt';
const INCOME_TAGS: QuickTag[] = ['HELB_DISBURSEMENT', 'PARENT_ALLOWANCE', 'SIDE_HUSTLE', 'MANUAL'];
const nairobiDay = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Nairobi' }).format(new Date(iso));

/**
 * Shrinks a phone photo before upload (NFR8): at most 1280 px on the long side, JPEG at 70%.
 * A 4 MB camera photo becomes roughly 150-300 KB, which matters on student data bundles.
 */
async function compress(file: File): Promise<Blob> {
  const bmp = await createImageBitmap(file).catch(() => null);
  if (!bmp) return file;
  const scale = Math.min(1, 1280 / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * scale); canvas.height = Math.round(bmp.height * scale);
  canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  return new Promise((res) => canvas.toBlob((b) => res(b ?? file), 'image/jpeg', 0.7));
}

/** WF-07 (M-Pesa SMS), WF-08 (receipt) and manual entry, for money out and money in. */
export default function Add() {
  const { user } = useAuth();
  const [params] = useSearchParams();   // the dashboard's quick actions open the SMS or receipt tab directly
  const [mode, setMode] = useState<Mode>(() => {
    const m = params.get('mode');
    return m === 'sms' || m === 'receipt' ? m : 'manual';
  });
  const [type, setType] = useState<'expense' | 'income'>('expense');
  const [tag, setTag] = useState<QuickTag>('MANUAL');
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [day, setDay] = useState(todayIso());
  const [sms, setSms] = useState('');
  const [draft, setDraft] = useState<MpesaDraft | null>(null);
  const [smsError, setSmsError] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [fieldErr, setFieldErr] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState<{ text: string; offline?: boolean } | null>(null);
  const [suggested, setSuggested] = useState<{ id: string; slug: string } | null>(null);
  // receipt
  const [scan, setScan] = useState<ReceiptScan | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const { refresh: refreshAlerts } = useUnreadAlerts();
  // categories are kept on the phone too, so entries can be typed offline
  const cats = useAsync(() => pf.categories()
    .then((c) => { saveSnapshot('categories', c); return c; })
    .catch((e) => { const snap = readSnapshot<StudentCategory[]>('categories'); if (isNetworkError(e) && snap) return snap.data; throw e; }), []);
  // day-to-day categories first, then essentials (as in the app); group payments are recorded by M-Pesa itself
  const all = (cats.data ?? []).filter((c) => !['chama-contribution', 'loan-repayment'].includes(c.slug));
  const categories: StudentCategory[] = [...all.filter((c) => c.kind === 'flexible'), ...all.filter((c) => c.kind !== 'flexible')];
  const noteId = useId(); const dayId = useId(); const smsId = useId();

  // read the pasted M-Pesa message as the student types (the server does the parsing)
  useEffect(() => {
    setDraft(null); setSmsError('');
    if (mode !== 'sms' || sms.trim().length < 20) return;
    const t = setTimeout(() => {
      pf.parseSms(sms.trim()).then((d) => { setDraft(d); setType(d.type); }).catch((e) => setSmsError(e instanceof ApiError ? e.message : 'Could not read that message'));
    }, 350);
    return () => clearTimeout(t);
  }, [sms, mode]);

  // suggest a category from what was typed, the M-Pesa counterparty or the receipt's merchant
  const describe = mode === 'sms' ? draft?.counterparty ?? '' : note;
  useEffect(() => {
    setSuggested(null);
    if (type !== 'expense' || describe.trim().length < 3 || !navigator.onLine) return;
    const t = setTimeout(() => {
      pf.categorise(describe.trim()).then((s) => { if (s.categoryId && s.slug) setSuggested({ id: s.categoryId, slug: s.slug }); }).catch(() => {});
    }, 400);
    return () => clearTimeout(t);
  }, [describe, type]);
  useEffect(() => { if (suggested && !categoryId) setCategoryId(suggested.id); }, [suggested]); // eslint-disable-line react-hooks/exhaustive-deps

  function reset() {
    setAmount(''); setNote(''); setDay(todayIso()); setSms(''); setDraft(null); setCategoryId(null); setFieldErr({}); setTag('MANUAL'); setSuggested(null);
    setScan(null); if (preview) URL.revokeObjectURL(preview); setPreview(null);
  }

  async function pickReceipt(file: File | undefined) {
    if (!file) return;
    setError(''); setSaved(null); setScan(null);
    if (preview) URL.revokeObjectURL(preview);
    setPreview(URL.createObjectURL(file));
    setScanning(true);
    try {
      const r = await pf.scanReceipt(await compress(file));
      setScan(r);
      setType('expense');
      setAmount(r.totalCents ? String(r.totalCents / 100) : '');
      setNote(r.merchant ?? '');
      setDay(r.date && r.date <= todayIso() && r.date >= addDaysIso(todayIso(), -30) ? r.date : todayIso());
      if (r.suggestedCategoryId) setCategoryId(r.suggestedCategoryId);
    } catch (e) {
      setError(isNetworkError(e) ? 'Scanning needs a connection. Type the total under Manual instead.' : (e as Error).message);
    } finally { setScanning(false); }
  }

  async function save() {
    setError(''); setFieldErr({}); setSaved(null);
    let body: Record<string, unknown> & { clientRef: string };
    const clientRef = newRef();
    if (mode === 'sms') {
      if (!draft) { setError(smsError || 'Paste an M-Pesa confirmation message first.'); return; }
      if (draft.type === 'expense' && !categoryId) { setFieldErr({ categoryId: 'Choose what it was for' }); return; }
      body = { type: draft.type, amountCents: draft.amountCents, mpesaCode: draft.mpesaCode, occurredAt: draft.occurredAt, tag: 'MPESA', clientRef,
        note: draft.counterparty ? `${draft.type === 'income' ? 'From' : 'Paid to'} ${draft.counterparty}`.slice(0, 140) : '',
        categoryId: draft.type === 'expense' ? categoryId : null, suggestedSlug: draft.type === 'expense' && suggested ? suggested.slug : undefined };
    } else {
      const cents = readCents(amount);
      const errs: Record<string, string> = {};
      if (!(cents > 0)) errs.amount = type === 'expense' ? 'Enter how much you spent' : 'Enter how much you received';
      if (type === 'expense' && !categoryId) errs.categoryId = 'Choose what it was for';
      if (Object.keys(errs).length) { setFieldErr(errs); return; }
      // today's entries use the current time; earlier days use midday Nairobi time
      const occurredAt = day === todayIso() ? new Date().toISOString() : new Date(`${day}T12:00:00+03:00`).toISOString();
      body = { type, amountCents: cents, categoryId: type === 'expense' ? categoryId : null, note: note.trim(), occurredAt, tag: type === 'income' ? tag : 'MANUAL', clientRef,
        ...(type === 'expense' && suggested ? { suggestedSlug: suggested.slug } : {}),
        ...(mode === 'receipt' && scan ? { receiptId: scan.id } : {}) };
    }
    setBusy(true);
    try {
      const res = await pf.addEntry(body);
      const cents = body.amountCents as number;
      const left = res.plan?.leftTodayCents;
      setSaved({ text: body.type === 'income' ? `Added ${ksh(cents)} money in.` : `Saved ${ksh(cents)}.` + (left === undefined ? ''
        : left >= 0 ? ` ${ksh(left)} left to spend today.` : ` That is ${ksh(-left)} over today's limit; PesaFlex spreads it over the rest of your plan, so the next days' limits are a little lower.`) });
      reset(); refreshAlerts();
    } catch (e) {
      if (isNetworkError(e) && mode !== 'receipt' && user) {
        // no connection: keep it on this phone and upload it later (FR8)
        queueEntry(user.id, body);
        setSaved({ text: `Saved ${ksh(body.amountCents as number)} on this phone. It will be added to your plan when you are back online.`, offline: true });
        reset();
      } else {
        if (e instanceof ApiError && e.details) setFieldErr(Object.fromEntries(e.details.map((d) => [d.path.split('.')[0]!.replace('amountCents', 'amount'), d.message])));
        setError(e instanceof Error ? e.message : 'Could not save');
      }
    } finally { setBusy(false); window.scrollTo({ top: 0, behavior: 'smooth' }); }
  }

  const categoryChips = (
    <>
      <Label>Category</Label>
      <ChipRow>
        {categories.map((c) => <Chip key={c.id} label={c.name} selected={categoryId === c.id} suggested={suggested?.id === c.id && categoryId !== c.id}
          onClick={() => setCategoryId(categoryId === c.id ? null : c.id)} />)}
      </ChipRow>
      {suggested && categoryId === suggested.id && <p className="-mt-2 mb-3 flex items-center gap-1 text-xs text-ink-soft"><Icon name="spark" size={12} /> Suggested from what you typed. Tap another category if it is wrong.</p>}
      {fieldErr.categoryId && <p className="-mt-2 mb-3 text-sm text-overspend" role="alert">{fieldErr.categoryId}</p>}
    </>
  );

  const detailFields = (
    <>
      <Field label="What was it for? (optional)" htmlFor={noteId}>
        <input id={noteId} className="field !py-3 text-base" maxLength={140} value={note} onChange={(e) => setNote(e.target.value)} placeholder={type === 'expense' ? 'Lunch – Café' : 'From Mum'} />
      </Field>
      <Field label="Date" htmlFor={dayId} error={fieldErr.occurredAt}>
        <input id={dayId} type="date" className="field !py-3 text-base" value={day} max={todayIso()} min={addDaysIso(todayIso(), -30)} onChange={(e) => setDay(e.target.value || todayIso())} />
      </Field>
    </>
  );

  return (
    <Screen title={mode === 'receipt' ? 'Scan receipt' : 'Log expense'} back="/">
      <Segmented label="How to add" value={mode} onChange={(m) => { setMode(m); setError(''); setSaved(null); reset(); }} options={[
        { value: 'manual', label: 'Manual' }, { value: 'sms', label: 'M-Pesa SMS' }, { value: 'receipt', label: 'Receipt' },
      ]} />
      {saved && <Panel variant={saved.offline ? 'warn' : 'highlight'}><p role="status" className="text-[17px]">{saved.offline ? '◷' : '✓'} {saved.text}</p></Panel>}
      <Notice>{error}</Notice>

      {mode === 'manual' && (
        <form onSubmit={(e) => { e.preventDefault(); void save(); }} noValidate>
          <div className="mb-4 grid grid-cols-2 rounded-full bg-mint p-1 text-sm font-semibold" role="radiogroup" aria-label="Money out or in">
            {(['expense', 'income'] as const).map((t) => (
              <button key={t} type="button" role="radio" aria-checked={type === t} onClick={() => setType(t)}
                className={`min-h-[38px] rounded-full ${type === t ? 'bg-surface text-heading shadow-sm' : 'text-ink-soft'}`}>{t === 'expense' ? 'Money out' : 'Money in'}</button>
            ))}
          </div>
          <AmountBox label="Amount" value={amount} onChange={setAmount} error={fieldErr.amount} />
          {type === 'expense' ? (
            <>
              <Field label="What was it for? (optional)" htmlFor={noteId}>
                <input id={noteId} className="field !py-3 text-base" maxLength={140} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Lunch – Café" />
              </Field>
              {categoryChips}
              <Field label="Date" htmlFor={dayId} error={fieldErr.occurredAt}>
                <input id={dayId} type="date" className="field !py-3 text-base" value={day} max={todayIso()} min={addDaysIso(todayIso(), -30)} onChange={(e) => setDay(e.target.value || todayIso())} />
              </Field>
            </>
          ) : (
            <>
              <Label>Source</Label>
              <ChipRow>{INCOME_TAGS.map((t) => <Chip key={t} label={t === 'MANUAL' ? 'Other' : QUICK_TAG_LABELS[t]} selected={tag === t} onClick={() => setTag(t)} />)}</ChipRow>
              {detailFields}
            </>
          )}
          <button className="btn-primary w-full !min-h-[50px] text-base" disabled={busy || !amount}>{busy ? 'Saving…' : type === 'expense' ? 'Save expense' : 'Save money in'}</button>
          <p className="mt-2 text-center text-xs text-ink-faint">Works offline: entries are kept on this phone and added when you reconnect.</p>
        </form>
      )}

      {mode === 'sms' && (
        <form onSubmit={(e) => { e.preventDefault(); void save(); }} noValidate>
          <Field label="Paste M-Pesa confirmation message" htmlFor={smsId}>
            <textarea id={smsId} rows={4} maxLength={1000} className="field font-mono !text-[13px]" value={sms} onChange={(e) => setSms(e.target.value)}
              placeholder="QJK7XXXXXX Confirmed. Ksh350.00 paid to CAMPUS CAFE on 22/9/26 at 1:15 PM. New M-PESA balance is Ksh…" />
          </Field>
          {draft ? (
            <Panel variant="highlight">
              <Label>Detected</Label>
              <Row left="Amount" right={<b>{ksh(draft.amountCents)}</b>} />
              <Row left={draft.type === 'income' ? 'From' : 'Paid to'} right={draft.counterparty ?? '–'} />
              <Row left="Code" right={draft.mpesaCode} />
              <Row last left="Date" right={`${shortDay(nairobiDay(draft.occurredAt))}, ${new Date(draft.occurredAt).toLocaleTimeString('en-KE', { hour: 'numeric', minute: '2-digit', timeZone: 'Africa/Nairobi' })}`} />
            </Panel>
          ) : smsError ? <p className="mb-3 text-sm text-overspend">{smsError}</p> : null}
          {(!draft || draft.type === 'expense') && categoryChips}
          <button className="btn-primary w-full !min-h-[50px] text-base" disabled={busy || !draft}>{busy ? 'Saving…' : draft?.type === 'income' ? 'Save money in' : 'Save expense'}</button>
          <p className="mt-2 text-center text-sm text-ink-soft">The same message cannot be added twice.</p>
        </form>
      )}

      {mode === 'receipt' && (
        <form onSubmit={(e) => { e.preventDefault(); void save(); }} noValidate>
          <input ref={fileRef} type="file" accept="image/*" capture="environment" className="sr-only" aria-label="Receipt photo"
            onChange={(e) => { void pickReceipt(e.target.files?.[0]); e.target.value = ''; }} />
          <button type="button" onClick={() => fileRef.current?.click()} disabled={scanning}
            className="mb-4 grid h-56 w-full place-items-center overflow-hidden rounded-2xl border-[1.5px] border-line bg-surface">
            {preview ? <img src={preview} alt="Your receipt" className="h-full w-full object-contain" /> : (
              <span className="grid h-40 w-44 place-items-center rounded border-[3px] border-dashed border-heading text-ink-faint">
                <span className="flex flex-col items-center gap-2 text-sm"><Icon name="camera" size={40} /> Take or choose a photo</span>
              </span>
            )}
          </button>
          {scanning && <Panel variant="highlight"><p role="status">Reading your receipt…</p></Panel>}
          {scan && (
            <>
              <Panel variant="highlight">
                <Label right={<span className="text-xs text-ink-soft">{Math.round(scan.confidence * 100)}% sure</span>}>Read from the receipt</Label>
                <Row left="Merchant" right={scan.merchant ?? 'not found'} />
                <Row left="Total" right={scan.totalCents !== null ? ksh(scan.totalCents) : 'not found'} />
                <Row last left="Date" right={scan.date ? shortDay(scan.date) : 'not found'} />
                <p className="mt-2 text-xs text-ink-soft">Check and correct anything below before saving. {scan.provider === 'tesseract' ? 'Read on the PesaFlex server; your photo is stored encrypted.' : 'Read by Mindee; your photo is stored encrypted.'}</p>
              </Panel>
              <AmountBox label="Total" value={amount} onChange={setAmount} error={fieldErr.amount} />
              <Field label="Merchant" htmlFor={noteId}>
                <input id={noteId} className="field !py-3 text-base" maxLength={140} value={note} onChange={(e) => setNote(e.target.value)} />
              </Field>
              {categoryChips}
              <Field label="Date" htmlFor={dayId} error={fieldErr.occurredAt}>
                <input id={dayId} type="date" className="field !py-3 text-base" value={day} max={todayIso()} min={addDaysIso(todayIso(), -30)} onChange={(e) => setDay(e.target.value || todayIso())} />
              </Field>
              <button className="btn-primary w-full !min-h-[50px] text-base" disabled={busy || !amount}>{busy ? 'Saving…' : 'Save expense'}</button>
            </>
          )}
          {!scan && !scanning && <p className="text-center text-sm text-ink-soft">Hold the receipt flat in good light. PesaFlex reads the merchant, total and date; you check them before saving.</p>}
        </form>
      )}
      <p className="mt-6 text-center text-sm text-ink-soft"><Link to="/expenses" className="underline underline-offset-4">See everything you have added</Link></p>
    </Screen>
  );
}
