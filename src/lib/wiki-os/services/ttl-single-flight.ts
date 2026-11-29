/**
 * ttl-single-flight.ts: a small in-process cache for an async read keyed by a string. A value is kept for `ttlMs`, and
 * calls that arrive while one is being computed share that one computation (single-flight). A rejection is never kept.
 * At most `maxEntries` are held; the oldest goes first.
 */
export function ttlSingleFlight<T>(
  compute: (key: string) => Promise<T>,
  options: { ttlMs: number; maxEntries: number; now?: () => number }
): (key: string) => Promise<T> {
  const { ttlMs, maxEntries, now = () => Date.now() } = options;
  const entries = new Map<string, { expiresAt: number; value: Promise<T> }>();

  return (key) => {
    const hit = entries.get(key);
    if (hit && hit.expiresAt > now()) return hit.value;

    const value = compute(key);
    const entry = { expiresAt: now() + ttlMs, value };
    entries.delete(key);
    entries.set(key, entry);
    if (entries.size > maxEntries) {
      const oldest = entries.keys().next().value;
      if (oldest !== undefined) entries.delete(oldest);
    }
    // A failed read is retried by the next call, not served again
    value.catch(() => {
      if (entries.get(key) === entry) entries.delete(key);
    });
    return value;
  };
}
