import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import type { Permission } from '@shared/permissions';
import { STAFF_ROLE_LABELS } from '@shared/permissions';
import { LogoMark } from '../components/Logo';
import { api } from '../lib/api';
import { useAdmin } from './session';
import { useTheme } from './theme';

const I = {
  dashboard: 'M4 13h6V4H4zm10 7h6V11h-6zM4 20h6v-4H4zm10-11h6V4h-6z',
  users: 'M16 19v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1M9.5 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M21 19v-1a4 4 0 0 0-3-3.87M15.5 3.13a3.5 3.5 0 0 1 0 6.75',
  txns: 'M7 7h13l-3-3M17 17H4l3 3',
  reports: 'M6 3h9l4 4v14H6zM14 3v5h5M9 13h6M9 17h4',
  analytics: 'M4 19V5M4 19h16M8 15l3-4 3 2 5-6',
  support: 'M4 5h16v11H8l-4 4zM8 10h8M8 13h5',
  bell: 'M18 16v-5a6 6 0 1 0-12 0v5l-2 2h16zM10 21h4',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
  log: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.6 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.6-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  logout: 'M15 4h4v16h-4M10 17l5-5-5-5M15 12H4',
  sun: 'M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10M12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4',
  moon: 'M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z',
  menu: 'M4 7h16M4 12h16M4 17h16',
  close: 'M6 6l12 12M18 6L6 18',
};
export const Icon = ({ d, size = 18 }: { d: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);

const NAV: { group: string; items: { to: string; label: string; icon: string; perm: Permission; end?: boolean }[] }[] = [
  { group: 'Overview', items: [
    { to: '/admin', label: 'Dashboard', icon: I.dashboard, perm: 'dashboard.view', end: true },
    { to: '/admin/analytics', label: 'Analytics', icon: I.analytics, perm: 'analytics.view' },
  ] },
  { group: 'Operations', items: [
    { to: '/admin/users', label: 'Users', icon: I.users, perm: 'users.view' },
    { to: '/admin/transactions', label: 'Transactions', icon: I.txns, perm: 'transactions.view' },
    { to: '/admin/support', label: 'Support', icon: I.support, perm: 'support.view' },
  ] },
  { group: 'Finance', items: [
    { to: '/admin/reports', label: 'Financial reports', icon: I.reports, perm: 'reports.view' },
  ] },
  { group: 'Platform', items: [
    { to: '/admin/notifications', label: 'Notifications', icon: I.bell, perm: 'notifications.view' },
    { to: '/admin/administrators', label: 'Administrators', icon: I.shield, perm: 'staff.manage' },
    { to: '/admin/audit-logs', label: 'Audit logs', icon: I.log, perm: 'audit.view' },
    { to: '/admin/settings', label: 'System settings', icon: I.settings, perm: 'settings.view' },
  ] },
];

/** Unread notification count, refreshed every minute and whenever the tab regains focus. */
function useUnread(enabled: boolean) {
  const [n, setN] = useState<{ unread: number; critical: number }>({ unread: 0, critical: 0 });
  const loc = useLocation();
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const load = () => api.get<{ unread: number; critical: number }>('/api/admin/notifications/unread-count').then((r) => alive && setN(r)).catch(() => {});
    load();
    const t = setInterval(load, 60_000);
    window.addEventListener('focus', load);
    window.addEventListener('pesaflex:notifications-changed', load);
    return () => { alive = false; clearInterval(t); window.removeEventListener('focus', load); window.removeEventListener('pesaflex:notifications-changed', load); };
  }, [enabled, loc.pathname]);
  return n;
}

export function AdminShell() {
  const { me, can, logout } = useAdmin();
  const { theme, toggle } = useTheme();
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  const unread = useUnread(can('notifications.view'));
  useEffect(() => setOpen(false), [loc.pathname]);

  const sidebar = (
    <nav aria-label="Admin" className="flex h-full flex-col">
      <Link to="/admin" className="flex items-center gap-2.5 px-5 py-5">
        <LogoMark size={34} className="rounded-[9px] ring-1 ring-white/15" />
        <span className="leading-tight">
          <span className="block font-display text-[19px] font-extrabold text-white">Pesa<span className="text-coin">Flex</span></span>
          <span className="block font-mono text-[10px] uppercase tracking-[0.2em] text-white/45">Admin console</span>
        </span>
      </Link>
      <div className="flex-1 overflow-y-auto px-3 pb-3">
        {NAV.map((g) => {
          const items = g.items.filter((i) => can(i.perm));
          if (!items.length) return null;
          return (
            <div key={g.group} className="mb-4">
              <p className="px-3 pb-1.5 font-mono text-[10px] uppercase tracking-[0.18em] text-white/35">{g.group}</p>
              {items.map((i) => (
                <NavLink key={i.to} to={i.to} end={i.end}
                  className={({ isActive }) => `group mb-0.5 flex items-center gap-3 rounded-xl px-3 py-2 text-[14px] font-medium transition-colors ${
                    isActive ? 'bg-white/[0.09] text-white shadow-[inset_2px_0_0_#E3A82B]' : 'text-white/65 hover:bg-white/[0.06] hover:text-white'}`}>
                  <Icon d={i.icon} />
                  <span className="flex-1">{i.label}</span>
                  {i.to === '/admin/notifications' && unread.unread > 0 && (
                    <span className={`num rounded-full px-1.5 text-[11px] ${unread.critical ? 'bg-overspend text-white' : 'bg-coin text-forest'}`}>{unread.unread > 99 ? '99+' : unread.unread}</span>
                  )}
                </NavLink>
              ))}
            </div>
          );
        })}
      </div>
      <div className="border-t border-white/10 p-3">
        <div className="mb-2 px-3">
          <p className="truncate text-sm font-semibold text-white">{me?.fullName}</p>
          <p className="truncate text-xs text-white/50">{me ? STAFF_ROLE_LABELS[me.role] : ''}</p>
        </div>
        <button onClick={() => void logout()} className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-[14px] font-medium text-white/65 hover:bg-white/[0.06] hover:text-white">
          <Icon d={I.logout} /> Sign out
        </button>
      </div>
    </nav>
  );

  return (
    <div className="min-h-screen bg-paper lg:flex">
      <a href="#admin-main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-surface focus:px-3 focus:py-2">Skip to content</a>
      <aside className="hidden w-[248px] shrink-0 bg-sidebar lg:sticky lg:top-0 lg:block lg:h-screen">{sidebar}</aside>
      {open && (
        <div className="fixed inset-0 z-40 bg-black/50 lg:hidden" onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}>
          <aside className="h-full w-[264px] animate-rise bg-sidebar">{sidebar}</aside>
        </div>
      )}
      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-30 flex items-center gap-2 border-b border-line bg-paper/85 px-4 py-2.5 backdrop-blur sm:px-6 lg:px-8">
          <button className="rounded-lg p-2 text-ink hover:bg-mint lg:hidden" onClick={() => setOpen(true)} aria-label="Open menu"><Icon d={I.menu} /></button>
          <p className="hidden text-xs text-ink-faint sm:block">
            Signed in as <span className="font-semibold text-ink-soft">{me?.email}</span> · idle sign-out after {me?.idleMinutes} min
          </p>
          <div className="ml-auto flex items-center gap-1">
            {can('notifications.view') && (
              <Link to="/admin/notifications" className="relative rounded-full p-2 text-ink-soft hover:bg-mint hover:text-ink" aria-label={`Notifications, ${unread.unread} unread`}>
                <Icon d={I.bell} />
                {unread.unread > 0 && <span className={`absolute right-1.5 top-1.5 h-2 w-2 rounded-full ${unread.critical ? 'bg-overspend' : 'bg-coin'}`} />}
              </Link>
            )}
            <button onClick={toggle} className="rounded-full p-2 text-ink-soft hover:bg-mint hover:text-ink" aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}>
              <Icon d={theme === 'dark' ? I.sun : I.moon} />
            </button>
          </div>
        </header>
        <main id="admin-main" className="px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
