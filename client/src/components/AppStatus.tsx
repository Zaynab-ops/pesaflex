import { useEffect, useState } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';

/**
 * Two small bars: one when the phone is offline (data needs a connection; nothing financial is
 * cached on the device), and one when a new version of the app is ready to load.
 */
export function AppStatus() {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false);
    window.addEventListener('online', on); window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);
  const { needRefresh: [needRefresh, setNeedRefresh], updateServiceWorker } = useRegisterSW({
    onRegisteredSW(_url, reg) {
      // check for a new version every hour while the app stays open
      if (reg) setInterval(() => { void reg.update(); }, 60 * 60_000);
    },
  });
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-[70] flex flex-col items-center gap-2 p-3" aria-live="polite">
      {/* the student app shows its own offline bar (entries are kept on the phone); this one is for the admin portal */}
      {!online && window.location.pathname.startsWith('/admin') && (
        <div className="pointer-events-auto rounded-full bg-ink px-4 py-2 text-sm font-medium text-white shadow-pop">
          You are offline. Changes will not be saved until you reconnect.
        </div>
      )}
      {needRefresh && (
        <div className="pointer-events-auto flex items-center gap-3 rounded-full bg-forest py-1.5 pl-4 pr-1.5 text-sm font-medium text-white shadow-pop">
          A new version of PesaFlex is ready.
          <button className="rounded-full bg-coin px-3 py-1.5 text-xs font-bold text-forest" onClick={() => void updateServiceWorker(true)}>Update</button>
          <button className="rounded-full px-2 py-1.5 text-xs text-white/70" onClick={() => setNeedRefresh(false)} aria-label="Later">Later</button>
        </div>
      )}
    </div>
  );
}
