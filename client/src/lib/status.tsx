import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { PublicStatus } from '@shared/schemas';
import { api } from './api';

const FALLBACK: PublicStatus = {
  maintenance: { enabled: false, message: '' }, registrationOpen: true, passwordMinLength: 10, supportEmail: 'support@pesaflex.co.ke',
  announcement: '', mpesaImportEnabled: true, maxEntryCents: 50_000_000,
};
const Ctx = createContext<PublicStatus>(FALLBACK);

/** Platform status for the student app: maintenance mode, sign-up availability, announcement. */
export function PlatformStatusProvider({ children }: { children: ReactNode }) {
  const [s, setS] = useState<PublicStatus>(FALLBACK);
  useEffect(() => {
    const load = () => api.get<PublicStatus>('/api/status').then(setS).catch(() => {});
    load();
    const onMaint = (e: Event) => setS((x) => ({ ...x, maintenance: { enabled: true, message: (e as CustomEvent<{ message: string }>).detail.message } }));
    window.addEventListener('pesaflex:maintenance', onMaint);
    window.addEventListener('online', load);
    const t = setInterval(load, 5 * 60_000);
    return () => { window.removeEventListener('pesaflex:maintenance', onMaint); window.removeEventListener('online', load); clearInterval(t); };
  }, []);
  return <Ctx.Provider value={s}>{children}</Ctx.Provider>;
}
export const usePlatformStatus = () => useContext(Ctx);
