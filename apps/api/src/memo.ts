/**
 * Short-lived RAM copies of expensive reads (this API process only).
 *
 * Security: callers build the key ONLY from ids the person was already authorized for (after
 * accessFor), so a copy is never served to someone who couldn't read the same rows. Copies live a
 * few seconds and are dropped by prefix when the underlying data changes.
 */
const store = new Map<string, { until: number; value: Promise<unknown> }>();
const MAX = 2000;

export function memo<T>(key: string, ttlMs: number, load: () => Promise<T>, now = Date.now()): Promise<T> {
  const hit = store.get(key);
  if (hit && hit.until > now) return hit.value as Promise<T>;
  const value = load();
  store.set(key, { until: now + ttlMs, value });
  value.catch(() => store.get(key)?.value === value && store.delete(key)); // errors are not remembered
  if (store.size > MAX) store.delete(store.keys().next().value!);
  return value;
}

/** Drop every copy whose key starts with this prefix (e.g. "uptime:"). */
export function forget(prefix: string) {
  for (const k of store.keys()) if (k.startsWith(prefix)) store.delete(k);
}
