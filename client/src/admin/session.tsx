import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import type { StaffMe } from '@shared/admin';
import type { Permission } from '@shared/permissions';
import { api, ApiError } from '../lib/api';

interface AdminSession {
  me: StaffMe | null;
  ready: boolean;
  /** true when the browser held a staff session that has since expired */
  expired: boolean;
  login: (email: string, password: string) => Promise<StaffMe>;
  logout: (reason?: 'expired') => Promise<void>;
  can: (p: Permission) => boolean;
}
const Ctx = createContext<AdminSession | null>(null);

/**
 * Staff session state. The cookie is HttpOnly and scoped to /api/admin, so this only knows
 * who is signed in, never the token. When the API reports an expired session the person is
 * sent back to the admin sign-in with a notice.
 */
export function AdminSessionProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<StaffMe | null>(null);
  const [ready, setReady] = useState(false);
  const [expired, setExpired] = useState(false);
  const nav = useNavigate();

  useEffect(() => {
    api.get<{ user: StaffMe | null; expired: boolean }>('/api/admin/auth/session')
      .then((r) => { setMe(r.user); setExpired(r.expired); })
      .catch(() => setMe(null))
      .finally(() => setReady(true));
  }, []);

  useEffect(() => {
    const onUnauthorized = (e: Event) => {
      const d = (e as CustomEvent<{ area: string; code?: string }>).detail;
      if (d?.area !== 'admin') return;
      setMe(null);
      nav(`/admin/login${d.code === 'session_expired' ? '?expired=1' : ''}`, { replace: true });
    };
    window.addEventListener('pesaflex:unauthorized', onUnauthorized);
    return () => window.removeEventListener('pesaflex:unauthorized', onUnauthorized);
  }, [nav]);

  const login = useCallback(async (email: string, password: string) => {
    const r = await api.post<{ user: StaffMe }>('/api/admin/auth/login', { email, password });
    setMe(r.user);
    return r.user;
  }, []);
  const logout = useCallback(async (reason?: 'expired') => {
    await api.post('/api/admin/auth/logout').catch((e: unknown) => { if (!(e instanceof ApiError)) throw e; });
    setMe(null);
    nav(`/admin/login${reason ? '?expired=1' : '?signedout=1'}`, { replace: true });
  }, [nav]);
  const can = useCallback((p: Permission) => !!me?.permissions.includes(p), [me]);

  return <Ctx.Provider value={{ me, ready, expired, login, logout, can }}>{children}</Ctx.Provider>;
}

export function useAdmin() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAdmin must be used inside AdminSessionProvider');
  return v;
}
