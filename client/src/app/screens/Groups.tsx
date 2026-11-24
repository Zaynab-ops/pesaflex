import { useEffect, useId, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  LOAN_PURPOSES, LOAN_PURPOSE_LABELS, type LoanPurpose, type LoanQuote, type LoanSummary, type PaymentSummary,
} from '@shared/groups';
import { ApiError } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import { addDaysIso, ksh, pf, shortDay, todayIso, whole } from '../data';
import { useUnreadAlerts } from '../Shell';
import { AmountBox, Bar, Chip, ChipRow, Field, Icon, Label, Loading, Notice, Panel, Row, Screen, Segmented, readCents } from '../ui';

const cycleWord = (f: 'weekly' | 'monthly') => (f === 'weekly' ? 'week' : 'month');

/**
 * The M-Pesa prompt in progress: "check your phone", then the result. PesaFlex never sees the PIN;
 * it waits for Safaricom's confirmation (or the simulator's) and then shows the M-Pesa receipt.
 */
function PaymentStatus({ id, what, onDone }: { id: string; what: string; onDone: (p: PaymentSummary) => void }) {
  const [p, setP] = useState<PaymentSummary | null>(null);
  useEffect(() => {
    let stop = false; let n = 0;
    const poll = async () => {
      if (stop) return;
      const r = await pf.payment(id).catch(() => null);
      if (r) setP(r);
      if (r && r.status !== 'pending') { onDone(r); return; }
      if (++n < 90) setTimeout(poll, n < 10 ? 1500 : 3000);
    };
    void poll();
    return () => { stop = true; };
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!p || p.status === 'pending') {
    return (
      <Panel variant="highlight">
        <p role="status" className="flex items-start gap-3">
          <Icon name="phone" size={28} className="shrink-0 text-heading" />
          <span><b className="text-heading">Check your phone.</b> Enter your M-PESA PIN in the prompt to pay {what}. PesaFlex never sees your PIN.
            {p?.simulated && <span className="mt-1 block text-xs text-ink-soft">Simulation: no prompt is sent and no real money moves.</span>}</span>
        </p>
      </Panel>
    );
  }
  return p.status === 'success' ? (
    <Panel variant="highlight"><p role="status">✓ M-Pesa confirmed {ksh(p.amountCents)}{p.mpesaReceipt ? ` · ${p.mpesaReceipt}` : ''}.{p.simulated ? ' (Simulated: no real money moved.)' : ''}</p></Panel>
  ) : (
    <Panel variant="bad"><p role="alert">The payment did not go through: {p.resultDesc ?? 'no answer from M-Pesa'}. Nothing was recorded; you can try again.</p></Panel>
  );
}

// ===================================================================== join or start a group
export function GroupNew() {
  const nav = useNavigate();
  const [tab, setTab] = useState<'join' | 'start'>('join');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('500');
  const [frequency, setFrequency] = useState<'weekly' | 'monthly'>('weekly');
  const [fee, setFee] = useState('0');
  const [startsOn, setStartsOn] = useState(todayIso());
  const [error, setError] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const ids = { code: useId(), name: useId(), fee: useId(), start: useId() };
  async function submit() {
    setError(''); setFields({}); setBusy(true);
    try {
      const g = tab === 'join' ? await pf.joinGroup(code.trim())
        : await pf.createGroup({ name: name.trim(), contributionCents: readCents(amount), frequency, loanFeePercent: Number(fee) || 0, startsOn });
      nav(`/groups/${g.id}`, { replace: true });
    } catch (e) {
      if (e instanceof ApiError && e.details) setFields(Object.fromEntries(e.details.map((d) => [d.path, d.message])));
      setError(e instanceof Error ? e.message : 'Something went wrong');
    } finally { setBusy(false); }
  }
  return (
    <Screen title="Savings groups" back="/goals">
      <Segmented label="Join or start" value={tab} onChange={(t) => { setTab(t); setError(''); }} options={[{ value: 'join', label: 'Join a group' }, { value: 'start', label: 'Start a group' }]} />
      <Notice>{error}</Notice>
      <form onSubmit={(e) => { e.preventDefault(); void submit(); }} noValidate>
        {tab === 'join' ? (
          <>
            <Field label="Group code" htmlFor={ids.code} error={fields.code} hint="Ask the group's chair for the 6-character code.">
              <input id={ids.code} className="field num !py-3 text-center text-2xl uppercase tracking-[0.3em]" maxLength={6} autoCapitalize="characters" autoComplete="off"
                value={code} onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} placeholder="HB7K2Q" />
            </Field>
            <button className="btn-primary w-full !min-h-[50px] text-base" disabled={busy || code.length !== 6}>{busy ? 'Joining…' : 'Join group'}</button>
          </>
        ) : (
          <>
            <Field label="Group name" htmlFor={ids.name} error={fields.name}>
              <input id={ids.name} className="field !py-3 text-base" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder="Hostel B Chama" />
            </Field>
            <AmountBox label="Each member contributes" value={amount} onChange={setAmount} error={fields.contributionCents} />
            <Label>How often</Label>
            <ChipRow>{(['weekly', 'monthly'] as const).map((f) => <Chip key={f} label={f === 'weekly' ? 'Every week' : 'Every month'} selected={frequency === f} onClick={() => setFrequency(f)} />)}</ChipRow>
            <div className="grid grid-cols-2 gap-3">
              <Field label="First contribution" htmlFor={ids.start} error={fields.startsOn}>
                <input id={ids.start} type="date" className="field !py-3 text-base" min={addDaysIso(todayIso(), -31)} value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
              </Field>
              <Field label="Loan fee (flat, %)" htmlFor={ids.fee} error={fields.loanFeePercent} hint="0 to 10. Never interest.">
                <input id={ids.fee} inputMode="decimal" className="field num !py-3 text-base" value={fee} onChange={(e) => setFee(e.target.value.replace(/[^0-9.]/g, ''))} />
              </Field>
            </div>
            <button className="btn-primary w-full !min-h-[50px] text-base" disabled={busy || name.trim().length < 3}>{busy ? 'Creating…' : 'Create group'}</button>
            <p className="mt-2 text-center text-xs text-ink-faint">You become the chair. Members join with the code PesaFlex gives you.</p>
          </>
        )}
      </form>
    </Screen>
  );
}

// ===================================================================== WF-10: group savings
export function GroupScreen() {
  const { id } = useParams<{ id: string }>();
  const g = useAsync(() => pf.group(id!), [id]);
  const caps = useAsync(() => pf.capabilities(), []);
  const [paying, setPaying] = useState<{ id: string; what: string; done?: boolean } | null>(null);
  const [error, setError] = useState('');
  const [showAll, setShowAll] = useState(false);
  const { refresh } = useUnreadAlerts();
  const d = g.data;

  async function run(start: () => Promise<string>, what: string) {
    setError('');
    try { setPaying({ id: await start(), what }); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not start the payment'); }
  }
  return (
    <Screen title={d?.name ?? 'Group'} back="/goals">
      <Notice>{g.error?.message ?? error}</Notice>
      {g.loading && !d ? <Loading /> : d && (
        <>
          <Panel variant="highlight">
            <div className="grid grid-cols-[1fr_auto] gap-3">
              <div><Label>Group balance</Label><p className="font-display text-[34px] font-extrabold leading-none text-heading">{ksh(d.balanceCents)}</p></div>
              <div><Label>Members</Label><p className="num text-xl font-semibold text-heading">{d.memberCount}</p></div>
            </div>
            <p className="mt-2 text-ink-soft">{ksh(d.contributionCents)} {d.frequency} · payout rotates · code <span className="num font-semibold text-heading">{d.joinCode}</span></p>
          </Panel>
          {caps.data?.mpesa === 'simulate' && <p className="mb-3 rounded-xl bg-coin-soft px-3 py-2 text-sm text-coin-ink">M-Pesa is in simulation mode: payments are confirmed automatically and no real money moves.</p>}

          <Label right={<span className="text-xs text-ink-soft">{d.cycleNo > 0 ? `${shortDay(d.cycleStart)} – ${shortDay(d.cycleEnd)}` : `starts ${shortDay(d.startsOn)}`}</span>}>Contributions this {cycleWord(d.frequency)}</Label>
          <ul className="mb-3 divide-y divide-line border-y border-line">
            {(showAll ? d.members : d.members.slice(0, 4)).map((m) => (
              <li key={m.userId} className="flex min-h-[46px] items-center justify-between gap-3">
                <span>{m.name}{m.isMe ? ' (you)' : ''}{m.role === 'chair' ? <span className="ml-2 text-xs text-ink-faint">chair</span> : null}</span>
                <span className={m.paidThisCycle ? 'num' : 'text-ink-soft'}>{m.paidThisCycle ? <>✓ {whole(d.contributionCents)}</> : 'pending'}</span>
              </li>
            ))}
            {!showAll && d.members.length > 4 && (
              <li><button className="flex min-h-[46px] w-full items-center justify-between" onClick={() => setShowAll(true)}>+{d.members.length - 4} more <Icon name="chevron" size={16} /></button></li>
            )}
          </ul>
          {d.nextPayout && (
            <Panel>
              <Label>Next payout</Label>
              <p className="font-semibold text-heading">{d.nextPayout.name} · {shortDay(d.nextPayout.date)}</p>
              <p className="text-sm text-ink-soft">{ksh(d.collectedThisCycleCents)} collected so far this {cycleWord(d.frequency)}</p>
              {d.myRole === 'chair' && d.collectedThisCycleCents > 0 && (
                <button className="btn-ghost mt-3 w-full" onClick={() => void run(() => pf.payout(d.id), `${ksh(d.collectedThisCycleCents)} to ${d.nextPayout!.name}`)}>
                  Pay out {ksh(d.collectedThisCycleCents)} to {d.nextPayout.name} via M-Pesa
                </button>
              )}
            </Panel>
          )}

          {paying && <PaymentStatus id={paying.id} what={paying.what} onDone={() => { setPaying((p) => p && { ...p, done: true }); void g.reload(); refresh(); }} />}
          {!d.paidThisCycle && d.cycleNo > 0 && (!paying || paying.done) && d.pending.length === 0 && (
            <>
              <button className="btn-primary w-full !min-h-[50px] text-base"
                onClick={() => void run(() => pf.contribute(d.id), `your ${ksh(d.contributionCents)} contribution`)}>
                Contribute {ksh(d.contributionCents)} via M-Pesa
              </button>
              <p className="mt-2 text-center text-sm text-ink-soft">An STK prompt will appear on your phone. Enter your M-PESA PIN there. The app never sees your PIN.</p>
            </>
          )}
          {d.paidThisCycle && <p className="text-center text-sm text-ink-soft">✓ You have contributed this {cycleWord(d.frequency)}.</p>}

          <div className="mt-6 grid grid-cols-2 gap-3">
            <Link to={`/groups/${d.id}/borrow`} className="btn-ghost !min-h-[48px]">Borrow from group</Link>
            <Link to={`/groups/${d.id}/loans`} className="btn-ghost !min-h-[48px]">Loans and votes{d.loans.some((l) => !l.isMine && l.status === 'voting' && l.myVote === null) ? ' •' : ''}</Link>
          </div>
          <p className="mt-4 text-center text-xs text-ink-faint">You have contributed {ksh(d.myContributionsCents)} in total. Members see first names and initials only.</p>
        </>
      )}
    </Screen>
  );
}

// ===================================================================== WF-11: request a peer loan
export function BorrowScreen() {
  const { id } = useParams<{ id: string }>();
  const nav = useNavigate();
  const [amount, setAmount] = useState('');
  const [purpose, setPurpose] = useState<LoanPurpose>('COURSE_MATERIALS');
  const [instalments, setInstalments] = useState(2);
  const [first, setFirst] = useState(addDaysIso(todayIso(), 14));
  const [quote, setQuote] = useState<LoanQuote | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const firstId = useId();
  const group = useAsync(() => pf.group(id!), [id]);
  const cents = Math.floor(readCents(amount) / 100) * 100;

  useEffect(() => {
    setError('');
    const t = setTimeout(() => {
      pf.loanQuote(id!, { principalCents: Math.max(100, cents || 100), instalments, firstDueDate: first }).then(setQuote).catch((e) => setError((e as Error).message));
    }, 300);
    return () => clearTimeout(t);
  }, [id, cents, instalments, first]);

  async function send() {
    setBusy(true); setError('');
    try { await pf.requestLoan(id!, { principalCents: cents, purpose, instalments, firstDueDate: first }); nav(`/groups/${id}/loans`, { replace: true }); }
    catch (e) { setError((e as Error).message); setBusy(false); }
  }
  const a = quote?.affordability;
  return (
    <Screen title="Request a peer loan" back={`/groups/${id}`}>
      <Notice>{error}</Notice>
      {!quote ? <Loading /> : (
        <>
          <Panel variant="highlight">
            <div className="grid grid-cols-2 gap-3">
              <div><Label>Group pool</Label><p className="num text-lg font-semibold text-heading">{ksh(quote.poolCents)}</p></div>
              <div><Label>Your limit</Label><p className="num text-lg font-semibold text-heading">{ksh(quote.limitCents)}</p></div>
            </div>
            <p className="mt-1 text-sm text-ink-soft">Limit = {quote.limitMultiplier} × your contributions ({ksh(quote.myContributionsCents)}), within what the group can lend.</p>
          </Panel>
          <AmountBox label="Amount" value={amount} onChange={setAmount} />
          <Label>Purpose</Label>
          <ChipRow>{LOAN_PURPOSES.map((p) => <Chip key={p} label={LOAN_PURPOSE_LABELS[p]} selected={purpose === p} onClick={() => setPurpose(p)} />)}</ChipRow>
          <Label>Repay in</Label>
          <ChipRow>{[1, 2, 3, 4].map((n) => <Chip key={n} label={n === 1 ? '1 instalment' : `${n} instalments`} selected={instalments === n} onClick={() => setInstalments(n)} />)}</ChipRow>
          <Field label="First repayment" htmlFor={firstId} hint="Further instalments every two weeks.">
            <input id={firstId} type="date" className="field !py-3 text-base" min={addDaysIso(todayIso(), 1)} value={first} onChange={(e) => setFirst(e.target.value || first)} />
          </Field>
          {cents > 0 && (
            <>
              <Panel>
                <Row left={`Group fee (${quote.feePercent}%)`} right={ksh(quote.feeCents)} />
                <Row left="Total to repay" right={<b>{ksh(quote.totalCents)}</b>} />
                <Row last left="Schedule" right={quote.schedule.map((s) => `${shortDay(s.dueDate)} · ${whole(s.amountCents)}`).join(', ')} />
              </Panel>
              {a && (
                <Panel variant={a.ok ? 'warn' : 'bad'}>
                  {a.dailyBeforeCents === null ? a.reason
                    : <>Affordability check: repayments will be added to your essentials. Your daily limit would fall from {ksh(a.dailyBeforeCents)} to {ksh(a.dailyAfterCents ?? 0)}.{a.ok ? '' : ` ${a.reason}`}</>}
                </Panel>
              )}
              {quote.problems.filter((p) => !/affordability/.test(p)).map((p) => <p key={p} className="mb-2 text-sm text-overspend">{p}</p>)}
            </>
          )}
          <button className="btn-primary w-full !min-h-[50px] text-base" disabled={busy || !cents || !quote.allowed} onClick={() => void send()}>
            {busy ? 'Sending…' : 'Send to group for approval'}
          </button>
          <p className="mt-2 text-center text-xs text-ink-faint">{group.data ? `${Math.floor(group.data.memberCount / 2) + 1} of ${group.data.memberCount} members must approve (your request counts as one). ` : ''}No interest is ever charged.</p>
        </>
      )}
    </Screen>
  );
}

// ===================================================================== WF-12: loan status, repayment and voting
export function GroupLoansScreen() {
  const { id } = useParams<{ id: string }>();
  const g = useAsync(() => pf.group(id!), [id]);
  const [paying, setPaying] = useState<{ id: string; what: string } | null>(null);
  const [error, setError] = useState('');
  const [voting, setVoting] = useState<string | null>(null);
  const { refresh } = useUnreadAlerts();
  const loans = g.data?.loans ?? [];
  const mine = loans.find((l) => l.isMine && ['voting', 'approved', 'disbursing', 'disbursed'].includes(l.status)) ?? loans.find((l) => l.isMine);
  const waiting = loans.filter((l) => !l.isMine && l.status === 'voting' && l.myVote === null);

  async function vote(l: LoanSummary, approve: boolean) {
    setVoting(l.id); setError('');
    try { await pf.vote(l.id, approve); await g.reload(); refresh(); } catch (e) { setError((e as Error).message); } finally { setVoting(null); }
  }
  async function repay(l: LoanSummary, instalmentId: string, amountCents: number) {
    setError('');
    try { setPaying({ id: await pf.repay(l.id, instalmentId), what: ksh(amountCents) }); } catch (e) { setError((e as Error).message); }
  }
  return (
    <Screen title={g.data ? `Loan · ${g.data.name}` : 'Loans'} back={`/groups/${id}`}>
      <Notice>{g.error?.message ?? error}</Notice>
      {g.loading && !g.data ? <Loading /> : (
        <>
          {mine ? <MyLoan loan={mine} onRepay={repay} paying={paying} onPaid={() => { void g.reload(); refresh(); }} onCancel={async () => { await pf.cancelLoan(mine.id).catch((e) => setError(e.message)); void g.reload(); }} />
            : <Panel><p className="text-ink-soft">You have no loan in this group.</p><Link to={`/groups/${id}/borrow`} className="btn-primary mt-3 w-full">Request a loan</Link></Panel>}

          <Label>Requests waiting for your vote</Label>
          {waiting.length === 0 ? <p className="mb-4 text-sm text-ink-soft">Nothing to vote on right now.</p> : waiting.map((l) => (
            <Panel key={l.id} variant="highlight">
              <p className="font-semibold text-heading">{l.borrowerName} · {ksh(l.principalCents)}</p>
              <p className="text-sm text-ink-soft">{LOAN_PURPOSE_LABELS[l.purpose]} · repay in {l.instalments.length} {l.instalments.length === 1 ? 'instalment' : 'instalments'} · {l.approvals} of {l.votesNeeded} approvals</p>
              <div className="mt-3 grid grid-cols-2 gap-3">
                <button className="btn-ghost !min-h-[46px]" disabled={voting === l.id} onClick={() => void vote(l, false)}>Decline</button>
                <button className="btn-primary !min-h-[46px]" disabled={voting === l.id} onClick={() => void vote(l, true)}>Approve</button>
              </div>
            </Panel>
          ))}
          {loans.filter((l) => !l.isMine && l.status !== 'voting').length > 0 && (
            <>
              <Label>Other loans in the group</Label>
              <ul className="divide-y divide-line border-y border-line text-sm">
                {loans.filter((l) => !l.isMine && l.status !== 'voting').map((l) => (
                  <li key={l.id} className="flex justify-between py-2.5"><span>{l.borrowerName} · {ksh(l.principalCents)}</span><span className="text-ink-soft">{STATUS[l.status]}</span></li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </Screen>
  );
}
const STATUS: Record<LoanSummary['status'], string> = {
  voting: 'Waiting for votes', approved: 'Approved, payout pending', rejected: 'Not approved', disbursing: 'Being paid out',
  disbursed: 'Being repaid', repaid: 'Repaid', cancelled: 'Cancelled',
};

function MyLoan({ loan, onRepay, paying, onPaid, onCancel }: {
  loan: LoanSummary; paying: { id: string; what: string } | null;
  onRepay: (l: LoanSummary, instalmentId: string, amountCents: number) => void; onPaid: () => void; onCancel: () => void;
}) {
  const next = loan.instalments.find((i) => !i.paidAt);
  const today = todayIso();
  const due = (d: string) => { const n = Math.round((Date.parse(d) - Date.parse(today)) / 86_400_000); return n < 0 ? `${-n} days late` : n === 0 ? 'due today' : `due in ${n} days`; };
  return (
    <>
      <Panel>
        <Label>Approval</Label>
        <p className="text-lg"><b className="text-heading">{loan.approvals} of {loan.memberCount} members approved</b> <span className="text-ink-soft">({loan.votesNeeded} needed)</span></p>
        <Bar className="my-2.5" percent={(loan.approvals / loan.memberCount) * 100} label="Approvals" />
        <p className="text-sm text-ink-soft">
          {loan.status === 'voting' ? `Requested ${shortDay(new Date(loan.requestedAt).toISOString().slice(0, 10))} · ${ksh(loan.principalCents)} for ${LOAN_PURPOSE_LABELS[loan.purpose].toLowerCase()}`
            : loan.disbursedAt ? `Approved · paid to your M-Pesa via B2C on ${shortDay(new Date(loan.disbursedAt).toISOString().slice(0, 10))}` : STATUS[loan.status]}
        </p>
        {loan.status === 'voting' && <button className="mt-3 text-sm text-overspend underline underline-offset-4" onClick={onCancel}>Cancel request</button>}
      </Panel>
      <Label>Repayment schedule</Label>
      <ul className="mb-3 divide-y divide-line border-y border-line">
        {loan.instalments.map((i) => (
          <li key={i.id} className="flex min-h-[46px] items-center justify-between">
            <span className="num">{shortDay(i.dueDate)} · {ksh(i.amountCents)}</span>
            <span className={i.paidAt ? '' : i.dueDate < today ? 'text-overspend' : 'text-ink-soft'}>{i.paidAt ? '✓ paid' : loan.status === 'disbursed' ? due(i.dueDate) : '–'}</span>
          </li>
        ))}
      </ul>
      {paying && <PaymentStatus id={paying.id} what={paying.what} onDone={onPaid} />}
      {loan.status === 'disbursed' && next && (
        <>
          <button className="btn-primary w-full !min-h-[50px] text-base" onClick={() => onRepay(loan, next.id, next.amountCents)}>Repay {ksh(next.amountCents)} via M-Pesa</button>
          <p className="mb-4 mt-2 text-center text-sm text-ink-soft">Confirm with your M-PESA PIN on your phone.</p>
        </>
      )}
      {loan.status === 'repaid' && <Panel variant="highlight">✓ Fully repaid. Thank you for keeping the group strong.</Panel>}
    </>
  );
}
