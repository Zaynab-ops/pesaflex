import { Link } from 'react-router-dom';
import type { StudentAlert } from '@shared/planning';
import { useAsync } from '../../lib/useAsync';
import { pf } from '../data';
import { useUnreadAlerts } from '../Shell';
import { Empty, Loading, Notice, Screen } from '../ui';

const ACTION: Record<StudentAlert['type'], { to: string; label: string } | null> = {
  RUNWAY_SHORT: { to: '/plan?tab=runway', label: 'See runway' },
  OVERSPEND: { to: '/plan?tab=weekly', label: 'See this week' },
  ESSENTIAL_DUE: { to: '/', label: 'Mark it paid' },
  SUPPORT_SUGGESTION: { to: '/support', label: 'Find support' },
  LOAN_VOTE: { to: '/goals', label: 'Vote now' },
  LOAN_UPDATE: { to: '/goals', label: 'See your loan' },
  REPAYMENT_DUE: { to: '/goals', label: 'Repay' },
  PAYMENT: { to: '/goals', label: 'See group' },
};
const TONE: Record<StudentAlert['severity'], string> = {
  CRITICAL: 'border-l-overspend',
  WARNING: 'border-l-coin',
  INFO: 'border-l-leaf',
};

function when(iso: string) {
  const d = new Date(iso);
  const mins = Math.round((Date.now() - d.getTime()) / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins} min ago`;
  if (mins < 24 * 60) return `${Math.round(mins / 60)} h ago`;
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Africa/Nairobi' });
}

/** WF-14: alerts about the survival plan. */
export default function Alerts() {
  const data = useAsync(() => pf.alerts(), []);
  const { refresh } = useUnreadAlerts();
  const alerts = data.data?.alerts ?? [];
  const unread = alerts.filter((a) => !a.isRead).length;

  async function read(a: StudentAlert) {
    if (a.isRead) return;
    data.setData({ ...data.data!, alerts: alerts.map((x) => (x.id === a.id ? { ...x, isRead: true } : x)) });
    await pf.markRead(a.id).catch(() => {});
    refresh();
  }
  async function readAll() {
    data.setData({ ...data.data!, alerts: alerts.map((x) => ({ ...x, isRead: true })) });
    await pf.markAllRead().catch(() => {});
    refresh();
  }

  return (
    <Screen title="Alerts" back="/" right={unread > 0 ? <button className="px-3 text-sm font-semibold underline underline-offset-4" onClick={() => void readAll()}>Mark all read</button> : undefined}>
      <Notice>{data.error?.message}</Notice>
      {data.loading && !data.data ? <Loading /> : alerts.length === 0 ? (
        <Empty title="No alerts" body="PesaFlex tells you here when your money is running short, a week goes over plan, or an essential is due." />
      ) : (
        <ul className="divide-y divide-line border-y border-line">
          {alerts.map((a) => {
            const action = ACTION[a.type];
            return (
              <li key={a.id} className={`border-l-4 py-3.5 pl-3 ${TONE[a.severity]} ${a.isRead ? 'opacity-70' : ''}`}>
                <div className="flex items-start justify-between gap-3">
                  <p className={`text-[16px] leading-snug ${a.isRead ? '' : 'font-semibold text-heading'}`}>{a.message}</p>
                  {!a.isRead && <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full bg-overspend" role="img" aria-label="Unread" />}
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                  <span className="text-ink-faint">{when(a.createdAt)}</span>
                  {action && <Link to={action.to} onClick={() => void read(a)} className="font-semibold text-heading underline underline-offset-4">{action.label}</Link>}
                  {!a.isRead && <button className="text-ink-soft underline underline-offset-4" onClick={() => void read(a)}>Mark read</button>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Screen>
  );
}
