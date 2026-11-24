import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { SessionUser } from '@shared/schemas';
import { api, ApiError } from './api';
import { forgetEverything, rememberUser, rememberedUser } from './offline';

interface AuthState {
  user: SessionUser | null;
  ready: boolean;
  /** the session could not be checked because there is no connection */
  offline: boolean;
  retry: () => void;
  login: (email: string, password: string) => Promise<SessionUser>;
  setSignedIn: (u: SessionUser) => void;
  logout: () => Promise<void>;
}
const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [ready, setReady] = useState(false);
  const [offline, setOffline] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    // the admin portal has its own session; don't look up a student session there
    if (window.location.pathname.startsWith('/admin')) { setReady(true); return; }
    api.get<{ user: SessionUser | null }>('/api/auth/session')
      .then((r) => { setUser(r.user); rememberUser(r.user); setOffline(false); })
      // a network failure is not a sign-out: open with the remembered student (offline mode), or say so
      .catch((e: unknown) => {
        const net = !(e instanceof ApiError);
        setOffline(net);
        setUser(net ? rememberedUser() : null);
      })
      .finally(() => setReady(true));
    const onExpired = (e: Event) => {
      if ((e as CustomEvent<{ area: string }>).detail?.area === 'student') { setUser(null); rememberUser(null); }
    };
    window.addEventListener('pesaflex:unauthorized', onExpired);
    const onOnline = () => setAttempt((n) => n + 1);
    window.addEventListener('online', onOnline);
    return () => { window.removeEventListener('pesaflex:unauthorized', onExpired); window.removeEventListener('online', onOnline); };
  }, [attempt]);
  const retry = useCallback(() => { setReady(false); setAttempt((n) => n + 1); }, []);

  const login = useCallback(async (email: string, password: string) => {
    const r = await api.post<{ user: SessionUser }>('/api/auth/login', { email, password });
    setUser(r.user); rememberUser(r.user); setOffline(false);
    return r.user;
  }, []);
  const logout = useCallback(async () => {
    await api.post('/api/auth/logout').catch(() => {});
    forgetEverything(); // the dashboard copy and any unsent entries leave the phone with the student
    setUser(null);
  }, []);

  return <Ctx.Provider value={{ user, ready, offline, retry, login, logout, setSignedIn: (u: SessionUser) => { setUser(u); rememberUser(u); } }}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth must be used inside AuthProvider');
  return v;
}
