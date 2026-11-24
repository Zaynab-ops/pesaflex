/**
 * Offline use (FR8, NFR6). On this phone only, PesaFlex keeps:
 *  - the signed-in student's name and e-mail, so the app opens without a connection;
 *  - the last dashboard it showed (plan, balance, recent entries), labelled with its time;
 *  - entries typed while offline, each with its own id, uploaded when the connection returns.
 * Nothing else is stored, and signing out deletes all of it. The server ignores a second upload of
 * the same entry, so a dropped connection mid-upload can never record money twice.
 */
import type { SessionUser } from '@shared/schemas';
import { api, ApiError } from './api';

const USER = 'pesaflex.user';
const QUEUE = 'pesaflex.queue';
const SNAP = 'pesaflex.snapshot.';

const read = <T>(k: string): T | null => { try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as T) : null; } catch { return null; } };
const write = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage full or blocked: offline copy not kept */ } };

/** Session ended (expired): forget who it was and the dashboard copy; unsent entries wait for the same student. */
export const rememberUser = (u: SessionUser | null) => {
  if (u) { write(USER, u); return; }
  try { for (const k of Object.keys(localStorage)) if (k === USER || k.startsWith(SNAP)) localStorage.removeItem(k); } catch { /* nothing stored */ }
};
export const rememberedUser = () => read<SessionUser>(USER);

export function forgetEverything() {
  try {
    for (const k of Object.keys(localStorage)) if (k === USER || k === QUEUE || k.startsWith(SNAP)) localStorage.removeItem(k);
  } catch { /* nothing stored */ }
}

// ---------------------------------------------------------------- last-seen data
export const saveSnapshot = (key: string, data: unknown) => write(SNAP + key, { at: Date.now(), data });
export const readSnapshot = <T>(key: string) => read<{ at: number; data: T }>(SNAP + key);

/** A failed request that never reached the server (no connection), as opposed to an error answer. */
export const isNetworkError = (e: unknown) => !(e instanceof ApiError) || e.status === 0;

// ---------------------------------------------------------------- entries waiting to be uploaded
export interface QueuedEntry { clientRef: string; userId: string; savedAt: number; body: Record<string, unknown>; error?: string }
export const queued = () => read<QueuedEntry[]>(QUEUE) ?? [];
const setQueue = (q: QueuedEntry[]) => { write(QUEUE, q); window.dispatchEvent(new CustomEvent('pesaflex:queue', { detail: q.length })); };

export function queueEntry(userId: string, body: Record<string, unknown> & { clientRef: string }) {
  setQueue([...queued(), { clientRef: body.clientRef, userId, savedAt: Date.now(), body: { ...body, queuedOffline: true } }]);
}

let flushing = false;
/** Uploads waiting entries in order; keeps any the server refuses, with its reason, for the student to see. */
export async function flushQueue(userId: string) {
  if (flushing || !navigator.onLine) return 0;
  flushing = true;
  let sent = 0;
  try {
    // only the student who typed an entry can upload it, even if someone else signs in on this phone
    for (const e of queued().filter((x) => x.userId === userId && !x.error)) {
      try {
        await api.post('/api/student/transactions', e.body);
        setQueue(queued().filter((x) => x.clientRef !== e.clientRef));
        sent++;
      } catch (err) {
        if (isNetworkError(err)) break; // still offline: try again later
        if (err instanceof ApiError && err.status === 401) break; // signed out: keep them for after sign-in
        setQueue(queued().map((x) => (x.clientRef === e.clientRef ? { ...x, error: (err as Error).message } : x)));
      }
    }
  } finally { flushing = false; }
  if (sent) window.dispatchEvent(new CustomEvent('pesaflex:synced', { detail: sent }));
  return sent;
}
export const dropQueued = (clientRef: string) => setQueue(queued().filter((x) => x.clientRef !== clientRef));
