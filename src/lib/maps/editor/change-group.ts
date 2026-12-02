/**
 * One user action that makes several saves (merge, split, bulk edit) is one step in History and one Undo. While
 * `asChangeGroup` runs, every tRPC request carries the same `x-map-change-group` id (see src/trpc/react.tsx).
 */
let current: string | null = null;

export const currentChangeGroup = (): string | null => current;

/** Runs `work` as one change group; a group already running (a nested action) is kept. */
export async function asChangeGroup<T>(work: () => Promise<T>): Promise<T> {
  if (current) return work();
  current = crypto.randomUUID();
  try {
    return await work();
  } finally {
    current = null;
  }
}
