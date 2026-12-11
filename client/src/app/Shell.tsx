import { createContext, Suspense, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { Logo } from '../components/Logo';
import { useAuth } from '../lib/auth';
import { usePlatformStatus } from '../lib/status';
import { pf } from './data';
import { flushQueue, queued } from '../lib/offline';
import { Icon, Loading, type IconName } from './ui';

// ---------------------------------------------------------------- light / dark theme for the student app
type Theme = 'light' | 'dark' | 'system';
const THEME_KEY = 'pesaflex.theme';
const ThemeCtx = createContext<{ theme: Theme; setTheme: (t: Theme) => void }>({ theme: 'system', setTheme: () => {} });
export const useStudentTheme = () => useContext(ThemeCtx);

function readTheme(): Theme {
  try { const t = localStorage.getItem(THEME_KEY); if (t === 'light' || t === 'dark' || t === 'system') return t; } catch { /* storage blocked */ }
  return 'system';
}
function StudentTheme({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(readTheme);
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    const apply = () => {
      const dark = theme === 'dark' || (theme === 'system' && !!mq?.matches);
      document.documentElement.classList.toggle('dark', dark);
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#146B4F' : '#0F3D2E');
    };
    apply();
    mq?.addEventListener?.('change', apply);
    return () => { mq?.removeEventListener?.('change', apply); document.documentElement.classList.remove('dark'); };
  }, [theme]);
  const setTheme = (t: Theme) => { setThemeState(t); try { localStorage.setItem(THEME_KEY, t); } catch { /* not remembered */ } };
  return <ThemeCtx.Provider value={{ theme, setTheme }}>{children}</ThemeCtx.Provider>;
}

// ---------------------------------------------------------------- unread alerts (badge on Home)
const AlertsCtx = createContext<{ unread: number; refresh: () => void }>({ unread: 0, refresh: () => {} });
export const useUnreadAlerts = () => useContext(AlertsCtx);
function AlertsProvider({ children }: { children: ReactNode }) {
  const [unread, setUnread] = useState(0);
  const loc = useLocation();
  const refresh = useCallback(() => { pf.unread().then(setUnread).catch(() => {}); }, []);
  useEffect(() => { refresh(); }, [refresh, loc.pathname]);
  return <AlertsCtx.Provider value={{ unread, refresh }}>{children}</AlertsCtx.Provider>;
}

// ---------------------------------------------------------------- navigation
const TABS: { to: string; label: string; icon: IconName; end?: boolean }[] = [
  { to: '/', label: 'Home', icon: 'home', end: true },
  { to: '/dashboard', label: 'Dashboard', icon: 'chart' },
  { to: '/plan', label: 'Plan', icon: 'plan' },
  { to: '/add', label: 'Add', icon: 'add' },
  { to: '/goals', label: 'Goals', icon: 'goals' },
  { to: '/support', label: 'Support', icon: 'support' },
];

/** The student app: the wireframes' bottom bar on phones, a side rail on wide screens. */
export function StudentShell() {
  const { announcement } = usePlatformStatus();
  const loc = useLocation();
  // group screens belong to the Goals tab (WF-10 to WF-12)
  const on = (to: string, isActive: boolean) => isActive || (to === '/goals' && loc.pathname.startsWith('/groups'));
  const { user, logout } = useAuth();
  return (
    <StudentTheme>
      <AlertsProvider>
        <div className="min-h-screen bg-paper lg:flex">
          {/* wide screens: side rail */}
          <aside className="hidden bg-sidebar text-white lg:sticky lg:top-0 lg:flex lg:h-screen lg:w-60 lg:shrink-0 lg:flex-col">
            <div className="px-5 py-6"><Logo /></div>
            <nav aria-label="Main" className="flex-1 px-3">
              {TABS.map((t) => (
                <NavLink key={t.to} to={t.to} end={t.end}
                  className={({ isActive }) => `mb-1 flex items-center gap-3 rounded-xl px-3 py-2.5 text-[15px] font-medium transition-colors ${on(t.to, isActive) ? 'bg-white text-forest' : 'text-white/75 hover:bg-white/10 hover:text-white'}`}>
                  <Icon name={t.icon} /> {t.label}
                </NavLink>
              ))}
            </nav>
            <div className="border-t border-white/10 px-5 py-4">
              <NavLink to="/profile" className="block truncate text-sm font-semibold hover:underline">{user?.fullName}</NavLink>
              <button className="mt-2 text-sm text-white/70 underline-offset-4 hover:text-white hover:underline" onClick={() => void logout()}>Sign out</button>
            </div>
          </aside>

          <div className="min-w-0 flex-1">
            {announcement && (
              <p role="status" className="bg-coin-soft px-4 py-2 text-center text-sm text-coin-ink pt-[calc(env(safe-area-inset-top)+0.5rem)] lg:pt-2">{announcement}</p>
            )}
            <OfflineBar />
            <main><Suspense fallback={<div className="pt-[env(safe-area-inset-top)]"><Loading /></div>}><Outlet /></Suspense></main>
          </div>

          {/* phones and tablets: the wireframes' bottom bar */}
          <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 border-t-[1.5px] border-line bg-paper/95 backdrop-blur lg:hidden pb-[env(safe-area-inset-bottom)]">
            <div className="mx-auto grid max-w-2xl grid-cols-6">
              {TABS.map((t) => (
                <NavLink key={t.to} to={t.to} end={t.end} className="group flex min-h-[64px] flex-col items-center justify-center gap-1 pt-1.5">
                  {({ isActive: a }) => { const isActive = on(t.to, a); return (
                    <>
                      <span className={`grid h-8 w-9 place-items-center rounded-lg border-[1.5px] border-primary transition-colors ${isActive ? 'bg-primary text-primary-fg' : 'bg-mint text-primary group-hover:bg-leaf-100'}`}>
                        <Icon name={t.icon} size={18} />
                      </span>
                      <span className={`text-[11.5px] ${isActive ? 'font-bold text-heading' : 'text-ink-soft'}`}>{t.label}</span>
                    </>
                  ); }}
                </NavLink>
              ))}
            </div>
          </nav>
          <InstallHint />
        </div>
      </AlertsProvider>
    </StudentTheme>
  );
}

// ---------------------------------------------------------------- "Add to Home Screen" help for iPhone
const HINT_KEY = 'pesaflex.installHint.dismissed';
/**
 * Android shows its own install prompt; iPhones don't. On iPhone/iPad Safari, outside the installed app,
 * explain the two taps once. Dismissing it is remembered on this device.
 */
function InstallHint() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const ua = navigator.userAgent;
    const ios = /iPhone|iPad|iPod/.test(ua) || (ua.includes('Macintosh') && navigator.maxTouchPoints > 1);
    const standalone = window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
    const otherBrowser = /CriOS|FxiOS|EdgiOS/.test(ua); // on iPhone, only Safari can add to the Home Screen (iOS 16.3 and older)
    let dismissed = false;
    try { dismissed = localStorage.getItem(HINT_KEY) === '1'; } catch { /* show it */ }
    setShow(ios && !standalone && !dismissed && !otherBrowser);
  }, []);
  if (!show) return null;
  const close = () => { setShow(false); try { localStorage.setItem(HINT_KEY, '1'); } catch { /* shows again next time */ } };
  return (
    <div role="dialog" aria-label="Install PesaFlex" className="fixed inset-x-3 z-40 animate-rise rounded-2xl border border-line bg-surface p-4 shadow-pop bottom-[calc(76px+env(safe-area-inset-bottom))] lg:hidden">
      <p className="font-semibold text-heading">Install PesaFlex on your iPhone</p>
      <p className="mt-1 text-sm text-ink-soft">
        Tap <span className="inline-flex translate-y-1 items-center text-primary"><Icon name="share" size={18} /></span> <b>Share</b> in Safari, then <b>Add to Home Screen</b>. PesaFlex then opens full-screen like any other app.
      </p>
      <button className="btn-ghost mt-3 w-full" onClick={close}>Got it</button>
    </div>
  );
}

// ---------------------------------------------------------------- offline status and upload of saved entries
function OfflineBar() {
  const { user } = useAuth();
  const [online, setOnline] = useState(() => navigator.onLine);
  const [waiting, setWaiting] = useState(() => queued().filter((q) => q.userId === user?.id).length);
  const [synced, setSynced] = useState(0);
  useEffect(() => {
    if (!user) return;
    const count = () => setWaiting(queued().filter((q) => q.userId === user.id).length);
    const up = () => { setOnline(true); void flushQueue(user.id); };
    const down = () => setOnline(false);
    const done = (e: Event) => { setSynced((e as CustomEvent<number>).detail); setTimeout(() => setSynced(0), 4000); };
    window.addEventListener('online', up); window.addEventListener('offline', down);
    window.addEventListener('pesaflex:queue', count); window.addEventListener('pesaflex:synced', done);
    void flushQueue(user.id);
    return () => {
      window.removeEventListener('online', up); window.removeEventListener('offline', down);
      window.removeEventListener('pesaflex:queue', count); window.removeEventListener('pesaflex:synced', done);
    };
  }, [user]);
  if (online && !waiting && !synced) return null;
  return (
    <p role="status" className={`px-4 py-2 text-center text-sm pt-[calc(env(safe-area-inset-top)+0.5rem)] lg:pt-2 ${online ? 'bg-mint text-heading' : 'bg-ink text-paper'}`}>
      {!online ? `You are offline. Showing your last saved figures${waiting ? `; ${waiting} ${waiting === 1 ? 'entry' : 'entries'} will upload when you reconnect` : ''}.`
        : synced ? `${synced} saved ${synced === 1 ? 'entry' : 'entries'} uploaded.`
        : `${waiting} ${waiting === 1 ? 'entry is' : 'entries are'} waiting to upload.`}
    </p>
  );
}
