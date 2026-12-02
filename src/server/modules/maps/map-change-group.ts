/**
 * The change group of the current request: the client sends `x-map-change-group` while one user action runs several
 * writes (merge cities, combine regions, bulk edits), and every change-log entry written in that request carries it.
 */
import { AsyncLocalStorage } from "node:async_hooks";

const store = new AsyncLocalStorage<string | null>();
const VALID = /^[A-Za-z0-9_-]{8,64}$/;

/** Runs a request with its change group (an invalid or missing header means none). */
export function runInMapChangeGroup<T>(header: string | null | undefined, run: () => T): T {
  return store.run(header && VALID.test(header) ? header : null, run);
}

export const currentMapChangeGroup = (): string | null => store.getStore() ?? null;
