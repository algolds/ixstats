/**
 * Process-wide guards for the public map render and export endpoints: a small promise semaphore (bounded
 * concurrency plus a bounded wait queue) and a tiny TTL cache that also dedupes in-flight loads.
 */

/** Thrown when the wait queue is full; routes answer it with 503 + Retry-After. */
export class RenderBusyError extends Error {
  readonly retryAfterSec: number;
  constructor(retryAfterSec = 5) {
    super("Map render queue is full");
    this.name = "RenderBusyError";
    this.retryAfterSec = retryAfterSec;
  }
}

export interface RenderLimiter {
  run<T>(task: () => Promise<T>): Promise<T>;
  /** Acquires a concurrency slot immediately (rejecting with RenderBusyError if full) and returns an idempotent release callback. */
  acquire(): Promise<() => void>;
}

/** At most `maxActive` tasks run at once and at most `maxQueued` wait; further callers reject with `RenderBusyError`. */
export function createRenderLimiter(maxActive: number, maxQueued: number): RenderLimiter {
  let active = 0;
  const waiting: Array<() => void> = [];

  const release = () => {
    const next = waiting.shift();
    if (next) next();
    else active -= 1;
  };

  const acquire = async (): Promise<() => void> => {
    if (active < maxActive) {
      active += 1;
    } else if (waiting.length >= maxQueued) {
      throw new RenderBusyError();
    } else {
      // The slot is handed over by `release`, so `active` stays unchanged for the next task.
      await new Promise<void>((resolve) => waiting.push(resolve));
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      release();
    };
  };

  return {
    acquire,
    async run<T>(task: () => Promise<T>): Promise<T> {
      const done = await acquire();
      try {
        return await task();
      } finally {
        done();
      }
    },
  };
}

// ponytail: one 8 GB server, so 2 concurrent renders and 8 waiting is the ceiling; raise only with more RAM.
export const renderLimiter = createRenderLimiter(2, 8);
/** Separate limiter for streaming GeoJSON exports so stalled downloads never starve map renders. */
export const exportLimiter = createRenderLimiter(3, 8);
/** Bounds concurrent on-demand PostGIS vector tile builds to protect the PostgreSQL connection pool. */
export const tileRenderLimiter = createRenderLimiter(6, 24);

/** Runs a heavy render under the global concurrency limit. */
export function withRenderSlot<T>(task: () => Promise<T>): Promise<T> {
  return renderLimiter.run(task);
}

/** Acquires a render slot for streaming responses; caller must invoke the returned release fn when done/cancelled. */
export function acquireRenderSlot(): Promise<() => void> {
  return renderLimiter.acquire();
}

/** Acquires an export stream slot isolated from image/PDF renders. */
export function acquireExportSlot(): Promise<() => void> {
  return exportLimiter.acquire();
}

/** Runs an on-demand PostGIS vector tile build under the bounded tile semaphore. */
export function withTileRenderSlot<T>(task: () => Promise<T>): Promise<T> {
  return tileRenderLimiter.run(task);
}

/** Insertion-ordered cache of promises: dedupes in-flight loads, expires after `ttlMs`, keeps at most `max` entries. */
export class PromiseCache<T> {
  private readonly entries = new Map<string, { at: number; value: Promise<T> }>();

  constructor(
    private readonly max: number,
    private readonly ttlMs: number
  ) {}

  get(key: string, load: () => Promise<T>): Promise<T> {
    const now = Date.now();
    const hit = this.entries.get(key);
    if (hit && now - hit.at < this.ttlMs) return hit.value;
    const value = load();
    this.entries.delete(key);
    this.entries.set(key, { at: now, value });
    value.catch(() => {
      if (this.entries.get(key)?.value === value) this.entries.delete(key);
    });
    while (this.entries.size > this.max) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
    return value;
  }

  clear(): void {
    this.entries.clear();
  }
}
