import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import type { Goal } from '@shared/planning';
import { ApiError } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import { ksh, monthYear, pf, whole } from '../data';
import { Bar, Empty, Field, Label, Loading, Notice, Panel, Screen, readCents } from '../ui';

/** WF-09: Savings goals. */
export default function Goals() {
  const goals = useAsync(() => pf.goals(), []);
  const list = goals.data ?? [];
  const replace = (g: Goal) => goals.setData(list.map((x) => (x.id === g.id ? g : x)));
  async function remove(g: Goal) {
    if (!window.confirm(`Delete ${g.name}? The money you saved stays on record; only the goal is removed.`)) return;
    await pf.deleteGoal(g.id).catch(() => {});
    goals.setData(list.filter((x) => x.id !== g.id));
  }
  return (
    <Screen title="Goals and groups">
      <Notice>{goals.error?.message}</Notice>
      {goals.loading && !goals.data ? <Loading /> : (
        <>
          {list.length === 0 && <Empty title="No goals yet" body="Save towards something: a laptop, fees for next semester, or an emergency fund." />}
          {list.map((g) => <GoalCard key={g.id} goal={g} onChange={replace} onDelete={() => void remove(g)} />)}
          <Link to="/goals/new" className="btn-ghost mt-1 w-full !min-h-[48px] border-[1.5px] !border-primary text-base !text-heading">+ New goal</Link>
          <Panel variant="highlight" className="mt-3">Tip: on days you spend under your limit, move the difference into a goal. Tap a goal to add money.</Panel>
        </>
      )}
      <Groups />
    </Screen>
  );
}

/** WF-10 entry point: the student's savings groups (chamas). */
function Groups() {
  const groups = useAsync(() => pf.groups(), []);
  const loans = useAsync(() => pf.loans(), []);
  const waiting = (loans.data ?? []).filter((l) => !l.isMine && l.status === 'voting' && l.myVote === null);
  return (
    <section className="mt-8">
      <Label right={<Link to="/groups/new" className="text-sm text-ink underline underline-offset-4">Join or start</Link>}>Savings groups (chamas)</Label>
      {waiting.length > 0 && (
        <Link to={`/groups/${waiting[0]!.groupId}/loans`} className="mb-3 block rounded-2xl border-[1.5px] border-primary bg-mint p-4">
          <span className="font-semibold text-heading">{waiting.length} loan {waiting.length === 1 ? 'request needs' : 'requests need'} your vote</span>
          <span className="block text-sm text-ink-soft">{waiting[0]!.borrowerName} · {ksh(waiting[0]!.principalCents)} · {waiting[0]!.groupName}</span>
        </Link>
      )}
      {groups.loading && !groups.data ? <Loading /> : (groups.data ?? []).length === 0 ? (
        <Panel><p className="text-ink-soft">Save together with friends: contribute through M-Pesa each week, take turns receiving the pot, and borrow small amounts from the group when you are short.</p>
          <Link to="/groups/new" className="btn-primary mt-3 w-full">Join or start a group</Link></Panel>
      ) : (groups.data ?? []).map((g) => (
        <Link key={g.id} to={`/groups/${g.id}`} className="mb-3 block rounded-2xl border-[1.5px] border-line bg-surface p-4">
          <span className="flex items-baseline justify-between gap-2">
            <span className="font-display text-lg font-bold text-heading">{g.name}</span>
            <span className="num shrink-0">{ksh(g.balanceCents)}</span>
          </span>
          <span className="block text-sm text-ink-soft">{g.memberCount} members · {ksh(g.contributionCents)} {g.frequency} · {g.paidThisCycle ? `you have paid this ${g.frequency === 'weekly' ? 'week' : 'month'}` : <b className="text-heading">your contribution is due</b>}</span>
        </Link>
      ))}
    </section>
  );
}

function GoalCard({ goal, onChange, onDelete }: { goal: Goal; onChange: (g: Goal) => void; onDelete: () => void }) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const id = useId();
  const left = Math.max(0, goal.targetCents - goal.savedCents);
  const done = left === 0;
  async function deposit() {
    setError(''); setBusy(true);
    try { onChange(await pf.deposit(goal.id, readCents(amount))); setOpen(false); setAmount(''); }
    catch (e) { setError(e instanceof ApiError || e instanceof Error ? e.message : 'Could not add the money'); }
    finally { setBusy(false); }
  }
  return (
    <Panel>
      <button className="block w-full text-left" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="flex items-baseline justify-between gap-2">
          <span className="font-display text-lg font-bold text-heading">{goal.name}</span>
          <span className="num shrink-0">{goal.savedCents > 0 ? ksh(goal.savedCents) : whole(0)} / {whole(goal.targetCents)}</span>
        </span>
        <Bar className="my-2.5" percent={goal.percent} label={`${goal.percent}% saved`} />
        <span className="block text-sm text-ink-soft">
          {done ? 'Goal reached 🎉' : `${ksh(left)} to go${goal.deadline ? ` · target ${monthYear(goal.deadline)}` : ''}${open ? '' : ' · tap to add money'}`}
        </span>
      </button>
      {open && (
        <div className="mt-4">
          <Notice>{error}</Notice>
          {!done && (
            <form onSubmit={(e) => { e.preventDefault(); void deposit(); }}>
              <Field label="Add money (KES)" htmlFor={id}>
                <input id={id} autoFocus inputMode="decimal" className="field num !py-3 text-base" placeholder={`Up to ${whole(left)}`} value={amount}
                  onChange={(e) => setAmount(e.target.value.replace(/[^0-9.,]/g, ''))} />
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <button type="button" className="btn-ghost !min-h-[46px]" onClick={() => setOpen(false)}>Cancel</button>
                <button className="btn-primary !min-h-[46px]" disabled={busy || !(readCents(amount) > 0)}>{busy ? 'Adding…' : 'Add'}</button>
              </div>
            </form>
          )}
          <button className="btn-danger mt-3 w-full" onClick={onDelete}>Delete goal</button>
        </div>
      )}
    </Panel>
  );
}
