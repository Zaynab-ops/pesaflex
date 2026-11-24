import { query } from '../db/pool.js';
import { DEFAULT_SETTINGS, settingsSchemas, type Settings, type SettingsKey } from '../../../shared/settings.js';

/** Runtime settings with a short in-process cache. Invalid stored values fall back to defaults. */
let cache: { at: number; value: Settings } | null = null;
const TTL_MS = 10_000;

export async function getSettings(): Promise<Settings> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.value;
  const { rows } = await query<{ key: string; value: unknown }>('SELECT key, value FROM settings');
  const value = structuredClone(DEFAULT_SETTINGS) as Settings;
  for (const r of rows) {
    if (!(r.key in settingsSchemas)) continue;
    const k = r.key as SettingsKey;
    const parsed = settingsSchemas[k].safeParse({ ...DEFAULT_SETTINGS[k], ...(r.value as object) });
    if (parsed.success) (value as Record<SettingsKey, unknown>)[k] = parsed.data;
  }
  cache = { at: Date.now(), value };
  return value;
}

export async function saveSetting<K extends SettingsKey>(key: K, value: Settings[K], actorId: string) {
  await query(
    `INSERT INTO settings (key, value, updated_at, updated_by) VALUES ($1, $2, now(), $3)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now(), updated_by = EXCLUDED.updated_by`,
    [key, JSON.stringify(value), actorId]);
  cache = null;
}

export function clearSettingsCache() { cache = null; }
