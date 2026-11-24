/**
 * Tiny fetch wrapper. The session lives in an HttpOnly cookie the browser sends
 * automatically (credentials: 'same-origin'); this code never sees or stores a token.
 * Every request carries the custom header the API's CSRF guard expects.
 */
export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: { path: string; message: string }[]) {
    super(message);
  }
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    credentials: 'same-origin',
    headers: {
      'X-Requested-With': 'pesaflex-web',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = data?.error ?? {};
    const area = url.startsWith('/api/admin') ? 'admin' : 'student';
    // the auth providers listen for these; /me and login failures are handled by their callers
    if (res.status === 401 && !/\/(me|session|login)$/.test(url)) {
      window.dispatchEvent(new CustomEvent('pesaflex:unauthorized', { detail: { area, code: e.code } }));
    }
    if (res.status === 503 && e.code === 'maintenance') {
      window.dispatchEvent(new CustomEvent('pesaflex:maintenance', { detail: { message: e.message } }));
    }
    throw new ApiError(res.status, e.code ?? 'error', e.message ?? 'Request failed', e.details);
  }
  return data as T;
}

/** Sends a file (receipt photo) as multipart form data. */
export async function upload<T>(url: string, form: FormData): Promise<T> {
  const res = await fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'X-Requested-With': 'pesaflex-web' }, body: form });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = data?.error ?? {};
    if (res.status === 401) window.dispatchEvent(new CustomEvent('pesaflex:unauthorized', { detail: { area: 'student', code: e.code } }));
    throw new ApiError(res.status, e.code ?? 'error', e.message ?? 'Upload failed', e.details);
  }
  return data as T;
}

/** Fetches a file from the API (CSV export) and hands it to the browser as a download. */
export async function download(url: string) {
  const res = await fetch(url, { credentials: 'same-origin', headers: { 'X-Requested-With': 'pesaflex-web' } });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new ApiError(res.status, data?.error?.code ?? 'error', data?.error?.message ?? 'Download failed');
  }
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'pesaflex-export.csv';
  const blob = await res.blob();
  const href = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}

export const api = {
  get: <T>(url: string) => request<T>('GET', url),
  post: <T>(url: string, body?: unknown) => request<T>('POST', url, body ?? {}),
  put: <T>(url: string, body: unknown) => request<T>('PUT', url, body),
  patch: <T>(url: string, body: unknown) => request<T>('PATCH', url, body),
  del: <T>(url: string) => request<T>('DELETE', url),
};

/** Build a query string from defined values only. */
export const qs = (o: Record<string, string | number | undefined>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
};
