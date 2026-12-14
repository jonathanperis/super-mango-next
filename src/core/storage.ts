/**
 * Safe JSON localStorage helpers (guarded cleanly for SSR / Bun / privacy modes).
 */

export function loadJsonStorage<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') {
    return fallback;
  }
  try {
    const storage = window.localStorage;
    if (!storage) return fallback;
    const raw = storage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed == null ? fallback : (parsed as T);
  } catch {
    return fallback;
  }
}

export function saveJsonStorage(key: string, value: unknown): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    const storage = window.localStorage;
    if (!storage) return;
    storage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota / private-browsing / SecurityError errors
  }
}
