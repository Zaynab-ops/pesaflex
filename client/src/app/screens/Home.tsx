import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { GroupSummary } from '@shared/groups';
import type { ExpenseRow, Goal, Level, SupportResource, SurvivalPlan } from '@shared/planning';
import { useAuth } from '../../lib/auth';
import { isNetworkError, readSnapshot, saveSnapshot } from '../../lib/offline';
import { useAsync } from '../../lib/useAsync';
import { ksh, pf, shortDay, whole } from '../data';
import { useUnreadAlerts } from '../Shell';
import { Bar, BarButton, Empty, Icon, Label, Loading, Notice, Panel, Row, Screen } from '../ui';

/** Everything the dashboard shows; also kept on the phone so it can be shown offline. */
interface HomeData {
  plan: SurvivalPlan | null;
  recent: ExpenseRow[];
  goals: Goal[];
  groups: GroupSummary[];
}

/** WF-05: Home, the student's starting screen. The charts are on the Dashboard tab. */
export default function Home() {
  const { user } = useAuth();
  const nav = useNavigate();
  const { unread } = useUnreadAlerts();
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const data = useAsync(async (): Promise<HomeData> => {
    try {
      const [plan, recent] = await Promise.all([pf.currentPlan(), pf.entries(1, 4)]);
      // the rest only adds detail: if one of them fails, the dashboard still opens
      const [goals, groups] = await Promise.allSettled([pf.goals(), pf.groups()]);
      const d: HomeData = {
        plan, recent: recent.items,
        goals: goals.status === 'fulfilled' ? goals.value : [],
        groups: groups.status === 'fulfilled' ? groups.value : [],
      };
      saveSnapshot('home', d); setSavedAt(null);
      return d;
    } catch (e) {
      // offline: show the last figures this phone saw, with their time
      const snap = isNetworkError(e) ? readSnapshot<Partial<HomeData>>('home') : null;
      if (!snap) throw e;
      setSavedAt(snap.at);
      return { plan: null, recent: [], goals: [], groups: [], ...snap.data };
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
        <HomeContent d={data.data} plan={data.data.plan} onTogglePaid={togglePaid} />
      ) : (
        <>
          <Panel variant="highlight">
            <Label>Safe to spend today</Label>
            <p className="text-[17px] leading-relaxed">You do not have a survival plan yet. Record the money you received and PesaFlex works out how much you can safely spend each day.</p>
            <Link to="/plan/new" className="btn-primary mt-4 w-full !min-h-[48px] text-base">Record funding</Link>
          </Panel>
          {data.data && <SavingsAndGroups goals={data.data.goals} groups={data.data.groups} />}
          {data.data && data.data.recent.length > 0 && <Recent items={data.data.recent} />}
        </>
      )}
    </Screen>
  );
}

const LEVEL: Record<Level, { text: string; cls: string }> = {
  ON_TRACK: { text: 'On track', cls: 'bg-mint text-leaf' },
  WARNING: { text: 'Spending fast', cls: 'bg-coin-soft text-coin-ink' },
  OVER: { text: 'Over today\'s limit', cls: 'bg-overspend-soft text-overspend' },
  CRITICAL: { text: 'Money running low', cls: 'bg-overspend-soft text-overspend' },
};

function HomeContent({ d, plan, onTogglePaid }: { d: HomeData; plan: SurvivalPlan; onTogglePaid: (p: SurvivalPlan, id: string, paid: boolean) => void }) {
  const st = plan.status_!;
  const over = st.leftTodayCents < 0;
  const total = plan.planningDays;
  const lasts = st.runwayDays === null ? total : Math.min(total, st.dayNo - 1 + st.runwayDays);
  const week = st.envelopes.find((e) => e.weekNo === st.currentWeek);
  const level = LEVEL[st.level];

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span className={`rounded-full px-3 py-1 text-sm font-semibold ${level.cls}`}>{level.text}</span>
        <span className="text-sm text-ink-soft">Day {st.dayNo} of {total} · next money {shortDay(plan.endDate)}</span>
      </div>

      <Panel variant="highlight">
        <Label>Safe to spend today</Label>
        <p className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-display text-[42px] font-extrabold leading-none text-heading">{ksh(Math.max(0, st.leftTodayCents))}</span>
          <span className="font-display text-lg font-bold text-ink-soft">left of {whole(st.safeToSpendCents)}</span>
        </p>
        <Bar className="my-3" percent={st.safeToSpendCents > 0 ? (st.spentTodayCents / st.safeToSpendCents) * 100 : 100} tone={over ? 'bad' : 'good'} label="Spent today" />
        <p className="text-ink-soft">Spent {ksh(st.spentTodayCents)} today{over ? <span className="font-semibold text-overspend"> · {ksh(-st.leftTodayCents)} over</span> : ''}</p>
        <QuickActions />
      </Panel>

      {st.level === 'CRITICAL' && <SupportPanel />}

      <Link to="/dashboard" className="mb-3 flex items-center justify-between gap-3 rounded-2xl border-[1.5px] border-line bg-surface px-4 py-3">
        <span className="min-w-0">
          <span className="block font-semibold text-heading">This week: {week ? `${whole(week.spentCents)} of ${whole(week.allocatedCents)}` : '–'}</span>
          <span className="block text-sm text-ink-soft">See weeks 1 to 4, the last 7 days and categories</span>
        </span>
        <span className="flex shrink-0 items-center gap-1 text-sm font-semibold text-leaf"><Icon name="chart" size={18} />Dashboard</span>
      </Link>

      <Panel>
        <Label>Runway</Label>
        <p className="font-display text-xl font-bold text-heading">Money lasts {lasts} of {total} days</p>
        <Bar className="my-3" percent={(lasts / total) * 100} tone={st.runsOutEarly ? 'bad' : 'good'} label="Runway" />
        <p className="text-ink-soft">{st.runsOutEarly ? `At this pace the money runs out ${total - lasts} day${total - lasts === 1 ? '' : 's'} early.` : 'At this pace the money lasts until the next disbursement.'}</p>
      </Panel>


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

      <SavingsAndGroups goals={d.goals} groups={d.groups} />
      <Recent items={d.recent} />
    </>
  );
}

/** The three ways to record money, one tap from the dashboard. */
function QuickActions() {
  const actions = [
    { to: '/add', label: 'Type it', icon: 'add' as const },
    { to: '/add?mode=sms', label: 'M-Pesa SMS', icon: 'phone' as const },
    { to: '/add?mode=receipt', label: 'Receipt', icon: 'camera' as const },
  ];
  return (
    <nav aria-label="Record money" className="mt-4 grid grid-cols-3 gap-2">
      {actions.map((a) => (
        <Link key={a.to} to={a.to}
          className="flex min-h-[48px] flex-col items-center justify-center gap-0.5 rounded-xl border border-leaf/30 bg-surface px-1 py-2 text-sm font-semibold text-heading">
          <Icon name={a.icon} size={18} />{a.label}
        </Link>
      ))}
    </nav>
  );
}

/** Savings goals and chamas at a glance. */
function SavingsAndGroups({ goals, groups }: { goals: Goal[]; groups: GroupSummary[] }) {
  if (!goals.length && !groups.length) return null;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {goals.length > 0 && (
        <Panel className="!mb-0">
          <Label right={<Link to="/goals" className="text-sm text-ink underline underline-offset-4">Goals</Link>}>Savings goals</Label>
          <ul className="space-y-2.5">
            {goals.slice(0, 2).map((g) => (
              <li key={g.id}>
                <div className="flex items-baseline justify-between gap-3 text-[15px]">
                  <span className="min-w-0 truncate text-ink">{g.name}</span>
                  <span className="num shrink-0 text-heading">{whole(g.savedCents)} / {whole(g.targetCents)}</span>
                </div>
                <Bar className="mt-1" percent={g.percent} label={`${g.name} saved`} />
              </li>
            ))}
          </ul>
        </Panel>
      )}
      {groups.length > 0 && (
        <Panel className="!mb-0">
          <Label>Chamas</Label>
          <ul>
            {groups.slice(0, 2).map((g, i) => (
              <li key={g.id}>
                <Link to={`/groups/${g.id}`} className={`flex items-baseline justify-between gap-3 py-2 ${i < Math.min(groups.length, 2) - 1 ? 'border-b border-line' : ''}`}>
                  <span className="min-w-0">
                    <span className="block truncate font-semibold text-heading">{g.name}</span>
                    <span className={`text-xs ${g.paidThisCycle ? 'text-leaf' : 'text-coin-ink'}`}>{g.paidThisCycle ? 'Paid this cycle' : `KSh ${whole(g.contributionCents)} due by ${shortDay(g.cycleEnd)}`}</span>
                  </span>
                  <span className="num shrink-0 text-heading">{ksh(g.balanceCents)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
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
