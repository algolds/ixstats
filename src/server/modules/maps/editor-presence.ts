/**
 * Live Editor Presence & Soft-Lock Registry (Batch 6: Working together):
 * Tracks who is active in a realm's map editor, which nation they have selected, and whether
 * they are currently reshaping borders — broadcasting updates on the existing `mapUpdateBus`
 * (`/api/sse/map-updates`). Entries expire automatically after `PRESENCE_TTL_MS`.
 */
import {
  broadcastEditorPresence,
  type EditorPresenceEntry,
} from "~/lib/maps/map-update-bus";

export const PRESENCE_TTL_MS = 45_000;

export interface PresenceHeartbeatInput {
  realmId: string;
  userId: string;
  displayName: string;
  featureId?: string | null;
  countryId?: string | null;
  nationName?: string | null;
  reshaping?: boolean;
  now?: number;
}

const byRealm = new Map<string, Map<string, EditorPresenceEntry>>();

function pruneRealm(realmId: string, now: number): EditorPresenceEntry[] {
  const map = byRealm.get(realmId);
  if (!map) return [];
  for (const [uid, entry] of map.entries()) {
    if (now - entry.updatedAt > PRESENCE_TTL_MS) {
      map.delete(uid);
    }
  }
  if (map.size === 0) {
    byRealm.delete(realmId);
    return [];
  }
  return [...map.values()].sort((a, b) => a.displayName.localeCompare(b.displayName));
}

/** Records or refreshes an editor's presence in a realm and broadcasts the live roster. */
export function heartbeatEditorPresence(input: PresenceHeartbeatInput): EditorPresenceEntry[] {
  const now = input.now ?? Date.now();
  let map = byRealm.get(input.realmId);
  if (!map) {
    map = new Map();
    byRealm.set(input.realmId, map);
  }

  const next: EditorPresenceEntry = {
    userId: input.userId,
    displayName: input.displayName.trim() || "Editor",
    realmId: input.realmId,
    featureId: input.featureId ?? null,
    countryId: input.countryId ?? null,
    nationName: input.nationName ?? null,
    reshaping: !!input.reshaping,
    updatedAt: now,
  };
  map.set(input.userId, next);
  const roster = pruneRealm(input.realmId, now);
  broadcastEditorPresence(input.realmId, roster);
  return roster;
}

/** Removes an editor from a realm's live roster and broadcasts the update. */
export function leaveEditorPresence(
  realmId: string,
  userId: string,
  now = Date.now()
): EditorPresenceEntry[] {
  const map = byRealm.get(realmId);
  if (map) map.delete(userId);
  const roster = pruneRealm(realmId, now);
  broadcastEditorPresence(realmId, roster);
  return roster;
}

/** Lists all currently active editors in a realm (optionally excluding the caller). */
export function listRealmPresence(
  realmId: string,
  options: { excludeUserId?: string; now?: number } = {}
): EditorPresenceEntry[] {
  const roster = pruneRealm(realmId, options.now ?? Date.now());
  return options.excludeUserId
    ? roster.filter((e) => e.userId !== options.excludeUserId)
    : roster;
}

/** Finds editors other than `excludeUserId` who hold an active soft-lock (reshaping) on a nation or realm. */
export function findReshapeLocks(
  realmId: string,
  options: { featureId?: string | null; countryId?: string | null; excludeUserId?: string; now?: number } = {}
): EditorPresenceEntry[] {
  const active = listRealmPresence(realmId, {
    excludeUserId: options.excludeUserId,
    now: options.now,
  });
  return active.filter((e) => {
    if (!e.reshaping) return false;
    if (options.featureId && e.featureId === options.featureId) return true;
    if (options.countryId && e.countryId === options.countryId) return true;
    return !options.featureId && !options.countryId;
  });
}

/** Clears the in-memory presence store (for unit tests). */
export function clearAllPresenceForTests(): void {
  byRealm.clear();
}
