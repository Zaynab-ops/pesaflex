import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { ExpenseRow, SupportResource, SurvivalPlan } from '@shared/planning';
import { useAuth } from '../../lib/auth';
import { isNetworkError, readSnapshot, saveSnapshot } from '../../lib/offline';
import { useAsync } from '../../lib/useAsync';
import { ksh, pf, shortDay, whole } from '../data';
import { useUnreadAlerts } from '../Shell';
import { Bar, BarButton, Empty, Label, Loading, Notice, Panel, Row, Screen } from '../ui';

/** WF-05: Dashboard. */
export default function Home() {
  const { user } = useAuth();
  const nav = useNavigate();
  const { unread } = useUnreadAlerts();
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const data = useAsync(async () => {
    try {
      const [plan, recent] = await Promise.all([pf.currentPlan(), pf.entries(1, 4)]);
      const d = { plan, recent: recent.items };
      saveSnapshot('home', d); setSavedAt(null);
      return d;
    } catch (e) {
      // offline: show the last figures this phone saw, with their time
      const snap = isNetworkError(e) ? readSnapshot<{ plan: SurvivalPlan | null; recent: ExpenseRow[] }>('home') : null;
      if (!snap) throw e;
      setSavedAt(snap.at);
      return snap.data;
    }
  }, []);
  const first = user?.fullName.split(' ')[0] ?? '';

  async function togglePaid(plan: SurvivalPlan, id: string, isPaid: boolean) {
    const updated = await pf.setEssentialPaid(plan.id, id, isPaid).catch(() => null);
    if (updated && data.data) data.setData({ ...data.data, plan: updated });
  }

  return (
    <Screen title={`Hi, ${first}`} right={<>
      <BarButton icon="bell" label="Alerts" badge={unread} onClick={() => nav('/alerts')} />
      <BarButton icon="user" label="Profile" onClick={() => nav('/profile')} />
    </>}>
      <Notice>{data.error && isNetworkError(data.error) ? 'You are offline and this phone has no saved figures yet.' : data.error?.message}</Notice>
      {savedAt && <p className="mb-3 text-sm text-ink-soft">Offline · figures from {new Date(savedAt).toLocaleString('en-KE', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}</p>}
      {data.loading && !data.data ? <Loading /> : data.data?.plan?.status_ ? (
        <Dashboard plan={data.data.plan} recent={data.data.recent} onTogglePaid={togglePaid} />
      ) : (
        <Panel variant="highlight">
          <Label>Safe to spend today</Label>
          <p className="text-[17px] leading-relaxed">You do not have a survival plan yet. Record the money you received and PesaFlex works out how much you can safely spend each day.</p>
          <Link to="/plan/new" className="btn-primary mt-4 w-full !min-h-[48px] text-base">Record funding</Link>
        </Panel>
      )}
      {data.data && !data.data.plan && data.data.recent.length > 0 && <Recent items={data.data.recent} />}
    </Screen>
  );
}

function Dashboard({ plan, recent, onTogglePaid }: { plan: SurvivalPlan; recent: ExpenseRow[]; onTogglePaid: (p: SurvivalPlan, id: string, paid: boolean) => void }) {
  const st = plan.status_!;
  const over = st.leftTodayCents < 0;
  const total = plan.planningDays;
  const lasts = st.runwayDays === null ? total : Math.min(total, st.dayNo - 1 + st.runwayDays);
  const paid = plan.essentials.filter((e) => e.isPaid).reduce((s, e) => s + e.amountCents, 0);
  const balance = plan.totals.fundingCents - st.spentTotalCents - paid;
  const week = st.envelopes.find((e) => e.weekNo === st.currentWeek);

  return (
    <>
      <Panel variant="highlight">
        <Label>Safe to spend today</Label>
        <p className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-display text-[42px] font-extrabold leading-none text-heading">{ksh(Math.max(0, st.leftTodayCents))}</span>
          <span className="font-display text-lg font-bold text-ink-soft">left of {whole(st.safeToSpendCents)}</span>
        </p>
        <Bar className="my-3" percent={st.safeToSpendCents > 0 ? (st.spentTodayCents / st.safeToSpendCents) * 100 : 100} tone={over ? 'bad' : 'good'} label="Spent today" />
        <p className="text-ink-soft">Spent {ksh(st.spentTodayCents)} today{over ? <span className="font-semibold text-overspend"> · {ksh(-st.leftTodayCents)} over</span> : ''}</p>
      </Panel>

      <Panel>
        <Label>Runway</Label>
        <p className="font-display text-xl font-bold text-heading">Money lasts {lasts} of {total} days</p>
        <Bar className="my-3" percent={(lasts / total) * 100} tone={st.runsOutEarly ? 'bad' : 'good'} label="Runway" />
        <p className="text-ink-soft">Day {st.dayNo} of {total} · next money {shortDay(plan.endDate)}</p>
      </Panel>

      {st.level === 'CRITICAL' && <SupportPanel />}

      <div className="grid grid-cols-2 gap-3">
        <Panel><Label>Balance</Label><p className="num text-lg font-semibold text-heading">{ksh(balance)}</p></Panel>
        <Panel><Label>This week</Label><p className="num whitespace-nowrap text-base font-semibold text-heading">{week ? `${whole(week.spentCents)} / ${whole(week.allocatedCents)}` : '–'}</p></Panel>
      </div>

      {plan.essentials.length > 0 && (
        <Panel>
          <Label>Essentials</Label>
          <ul className="flex flex-wrap gap-x-4 gap-y-1.5">
            {plan.essentials.map((e) => (
              <li key={e.id}>
                <button role="checkbox" aria-checked={e.isPaid} onClick={() => onTogglePaid(plan, e.id, !e.isPaid)}
                  className={`min-h-[32px] text-left text-[16px] ${e.isPaid ? 'text-leaf' : 'text-ink'}`}>
                  {e.isPaid ? '✓ ' : '○ '}{e.isPaid ? `${e.name} paid` : e.dueDate ? `${e.name} (due ${shortDay(e.dueDate)})` : e.name}
                </button>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-ink-faint">Tap an essential when you have paid it.</p>
        </Panel>
      )}
      <Recent items={recent} />
    </>
  );
}

function Recent({ items }: { items: ExpenseRow[] }) {
  return (
    <section className="mt-5">
      <Label right={items.length ? <Link to="/expenses" className="text-sm text-ink underline underline-offset-4">See all</Link> : null}>Recent</Label>
      {items.length ? items.map((x, i) => (
        <Row key={x.id} last={i === items.length - 1}
          left={x.note || x.category?.name || (x.type === 'income' ? 'Money in' : 'Expense')}
          right={<span className={x.type === 'income' ? 'text-leaf' : ''}>{x.type === 'income' ? '+' : '−'}{whole(x.amountCents)}</span>} />
      )) : <Empty title="Nothing yet" body="Use Add below whenever you spend money." />}
    </section>
  );
}

/** Shown when money is critically low: points the student to help (FR15). */
function SupportPanel() {
  const [names, setNames] = useState('');
  useEffect(() => {
    pf.resources().then((all: SupportResource[]) =>
      setNames(all.filter((r) => r.type === 'FOOD_SUPPORT' || r.type === 'FINANCIAL_AID').slice(0, 2).map((r) => r.name).join(' and '))).catch(() => {});
  }, []);
  return (
    <Panel variant="bad">
      <p className="font-display text-lg font-bold">Support available</p>
      <p className="mt-1 text-ink">Money is running low.{names ? ` ${names} may help.` : ''}</p>
      <Link to="/support" className="mt-2 inline-block font-semibold underline underline-offset-4">View options</Link>
    </Panel>
  );
}
