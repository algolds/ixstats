/**
 * History as the undo timeline (owner ruling 2026-12-02), pure:
 * - Undo acts on the viewer's newest live edit; Redo re-applies their newest undone one, until they save something new.
 * - A "revert" entry undoes an entry (or a group); a "redo" entry undoes a revert. Neither is ever an Undo target.
 * - Writes from one user action share a group, which Undo, Redo and Revert treat as one step.
 */
import type { Prisma } from "@prisma/client";
import type { RowRef } from "./map-change-log";

export interface LogRow {
  id: string;
  userId: string;
  kind: string;
  groupId: string | null;
  /** On a revert or redo entry: the entry it undid, or `group:<id>` for a whole group */
  revertOf: string | null;
  createdAt: Date;
  revertedAt: Date | null;
}

export const isUndoKind = (kind: string) => kind === "revert" || kind === "redo";
/** Renames and flags change the Country row too, which the log does not hold: Undo steps past them */
const notUndoable = (kind: string) => isUndoKind(kind) || kind === "identity";

/** The viewer's Undo and Redo targets from their own entries, newest first. */
export function undoTargets<T extends LogRow>(own: readonly T[]): { undo: T | null; redo: T | null } {
  const undo = own.find((r) => !notUndoable(r.kind) && !r.revertedAt) ?? null;
  const newestEdit = own.findIndex((r) => !isUndoKind(r.kind));
  const newer = newestEdit === -1 ? own : own.slice(0, newestEdit);
  const redo = newer.find((r) => r.kind === "revert" && !r.revertedAt) ?? null;
  return { undo, redo };
}

type Snapshot = Record<string, Prisma.JsonObject | null>;

interface UnitPart {
  createdAt: Date;
  features: readonly RowRef[];
  before: Snapshot;
  after: Snapshot;
}

const refKey = (r: RowRef) => `${r.table}:${r.id}`;

/** Several entries as one step: every row they touched, its earliest before and its newest after. */
export function combineUnit(parts: readonly UnitPart[]): { features: RowRef[]; before: Snapshot; after: Snapshot } {
  const ordered = [...parts].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const features = new Map<string, RowRef>();
  const before: Snapshot = {};
  const after: Snapshot = {};
  for (const part of ordered) {
    for (const ref of part.features) {
      const k = refKey(ref);
      if (!features.has(k)) {
        features.set(k, ref);
        before[k] = part.before[k] ?? null;
      }
      if (k in part.after) after[k] = part.after[k] ?? null;
    }
  }
  return { features: [...features.values()], before, after };
}
