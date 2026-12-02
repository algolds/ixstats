/**
 * Realm-admin Map Notes service (Batch 6: Working together):
 * Pinned to a spot ([lng, lat]) or nation, realm admins only, surfaced under "Needs attention"
 * until resolved, and persisted in `Realm.settings.map.notes` (zero DB migration).
 */
import { randomUUID } from "crypto";
import type { PrismaClient } from "@prisma/client";
import { MAX_MAP_NOTES_PER_REALM, type MapNote } from "~/lib/maps/map-notes";
import { parseRealmMapSettings, withRealmMapSettings } from "~/lib/maps/realm-map-settings";
import { broadcastMapUpdate } from "~/lib/maps/map-update-bus";
import { updateRealmSettings } from "~/server/modules/realms/realm-settings";

export async function listMapNotes(
  db: Pick<PrismaClient, "realm">,
  realmId: string,
  options: { includeResolved?: boolean } = {}
): Promise<MapNote[]> {
  const realm = await db.realm.findUnique({ where: { id: realmId }, select: { settings: true } });
  const notes = parseRealmMapSettings(realm?.settings).notes ?? [];
  const filtered = options.includeResolved ? notes : notes.filter((n) => !n.resolvedAt);
  return [...filtered].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function createMapNote(
  db: Pick<PrismaClient, "realm" | "$queryRaw">,
  realmId: string,
  author: { userId: string; displayName: string },
  input: {
    text: string;
    coordinates?: [number, number] | null;
    featureId?: string | null;
    countryId?: string | null;
    nationName?: string | null;
  }
): Promise<MapNote> {
  const text = input.text.trim();
  if (!text) throw new Error("Note text cannot be empty");

  const note: MapNote = {
    id: `note_${randomUUID().slice(0, 12)}`,
    text,
    coordinates: input.coordinates ?? null,
    featureId: input.featureId ?? null,
    countryId: input.countryId ?? null,
    nationName: input.nationName?.trim() || null,
    authorId: author.userId,
    authorName: author.displayName.trim() || "Admin",
    createdAt: new Date().toISOString(),
    resolvedAt: null,
    resolvedBy: null,
  };

  await updateRealmSettings(db, realmId, (current) => {
    const existing = parseRealmMapSettings(current).notes ?? [];
    if (existing.length >= MAX_MAP_NOTES_PER_REALM) {
      throw new Error(`A realm can store at most ${MAX_MAP_NOTES_PER_REALM} map notes`);
    }
    return withRealmMapSettings(current, { notes: [note, ...existing] });
  });

  broadcastMapUpdate("mapNotes", input.countryId ?? undefined, realmId);
  return note;
}

export async function setMapNoteResolved(
  db: Pick<PrismaClient, "realm" | "$queryRaw">,
  realmId: string,
  noteId: string,
  actorId: string,
  resolved: boolean
): Promise<MapNote | null> {
  let updatedNote: MapNote | null = null;
  await updateRealmSettings(db, realmId, (current) => {
    const existing = parseRealmMapSettings(current).notes ?? [];
    const next = existing.map((n) => {
      if (n.id !== noteId) return n;
      updatedNote = {
        ...n,
        resolvedAt: resolved ? new Date().toISOString() : null,
        resolvedBy: resolved ? actorId : null,
      };
      return updatedNote;
    });
    return withRealmMapSettings(current, { notes: next });
  });
  if (updatedNote) {
    broadcastMapUpdate("mapNotes", undefined, realmId);
  }
  return updatedNote;
}

export async function deleteMapNote(
  db: Pick<PrismaClient, "realm" | "$queryRaw">,
  realmId: string,
  noteId: string
): Promise<boolean> {
  let removed = false;
  await updateRealmSettings(db, realmId, (current) => {
    const existing = parseRealmMapSettings(current).notes ?? [];
    const remaining = existing.filter((n) => n.id !== noteId);
    removed = remaining.length !== existing.length;
    return withRealmMapSettings(current, { notes: remaining.length > 0 ? remaining : null });
  });
  if (removed) {
    broadcastMapUpdate("mapNotes", undefined, realmId);
  }
  return removed;
}
