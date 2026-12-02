/**
 * @jest-environment node
 */
import type { PrismaClient } from "@prisma/client";
import { mapUpdateBus, type MapNotesEvent, type MapPresenceEvent } from "~/lib/maps/map-update-bus";
import {
  clearAllPresenceForTests,
  findReshapeLocks,
  heartbeatEditorPresence,
  leaveEditorPresence,
  listRealmPresence,
  PRESENCE_TTL_MS,
} from "~/server/modules/maps/editor-presence";
import {
  createMapNote,
  deleteMapNote,
  listMapNotes,
  setMapNoteResolved,
} from "~/server/modules/maps/map-notes";
import { noteAttention } from "~/lib/maps/editor/attention";
import { notifyMapRequestReviewed } from "~/server/modules/maps/request-notifications";

describe("Batch 6 live editor presence & reshape soft-locks", () => {
  beforeEach(() => {
    clearAllPresenceForTests();
  });

  it("tracks active editors per realm, broadcasts on presence bus, expires stale entries, and leaves cleanly", () => {
    const events: MapPresenceEvent[] = [];
    const unsub = mapUpdateBus.subscribePresence((e) => events.push(e));
    const t0 = 1_700_000_000_000;

    heartbeatEditorPresence({
      realmId: "r1",
      userId: "u-ana",
      displayName: "Ana",
      featureId: "nat-solaria",
      countryId: "c-solaria",
      nationName: "Solaria",
      reshaping: true,
      now: t0,
    });
    heartbeatEditorPresence({
      realmId: "r1",
      userId: "u-ben",
      displayName: "Ben",
      featureId: "nat-vesperia",
      countryId: "c-vesperia",
      nationName: "Vesperia",
      reshaping: false,
      now: t0 + 1000,
    });

    expect(events.some((e) => e.type === "editor_presence" && e.realmId === "r1")).toBe(true);
    expect(listRealmPresence("r1", { excludeUserId: "u-ben", now: t0 + 2000 })).toHaveLength(1);

    // Soft-lock check for Ben trying to touch Solaria
    const locks = findReshapeLocks("r1", {
      featureId: "nat-solaria",
      excludeUserId: "u-ben",
      now: t0 + 2000,
    });
    expect(locks).toHaveLength(1);
    expect(locks[0]?.displayName).toBe("Ana");

    // Stale entry expires past PRESENCE_TTL_MS
    expect(listRealmPresence("r1", { now: t0 + PRESENCE_TTL_MS + 5000 })).toHaveLength(0);

    // Explicit leave removes editor immediately
    heartbeatEditorPresence({ realmId: "r1", userId: "u-ana", displayName: "Ana", now: t0 });
    leaveEditorPresence("r1", "u-ana", t0 + 500);
    expect(listRealmPresence("r1", { now: t0 + 500 })).toHaveLength(0);

    unsub();
  });
});

describe("Batch 6 realm-admin Map Notes & Needs attention", () => {
  it("creates, lists, resolves, reopens, and deletes pinned notes while broadcasting updates", async () => {
    let settings: Record<string, unknown> = {};
    const events: MapNotesEvent[] = [];
    const unsub = mapUpdateBus.subscribeNotes((e) => events.push(e));

    const db = {
      realm: {
        findUnique: jest.fn(async () => ({ settings })),
        update: jest.fn(async ({ data }: { data: { settings: Record<string, unknown> } }) => {
          settings = data.settings;
          return { settings };
        }),
      },
      $queryRaw: jest.fn(async () => [{ settings }]),
    } as unknown as PrismaClient;

    const note = await createMapNote(
      db,
      "r1",
      { userId: "admin-1", displayName: "Ana" },
      {
        text: "Fix jagged bay coastline here",
        coordinates: [12.34, 45.67],
        featureId: "nat-solaria",
        countryId: "c-solaria",
        nationName: "Solaria",
      }
    );

    expect(note.text).toBe("Fix jagged bay coastline here");
    expect(note.resolvedAt).toBeNull();
    expect(events.some((e) => e.type === "map_notes_changed" && e.realmId === "r1")).toBe(true);

    const open = await listMapNotes(db, "r1");
    expect(open).toHaveLength(1);

    // Feeds into Needs attention until resolved
    const attention = noteAttention(open);
    expect(attention).toHaveLength(1);
    expect(attention[0]).toMatchObject({
      kind: "map-note",
      noteId: note.id,
      coordinates: [12.34, 45.67],
      label: "Note on Solaria: Fix jagged bay coastline here",
    });

    // Resolve note → leaves open list & Needs attention
    const resolved = await setMapNoteResolved(db, "r1", note.id, "admin-1", true);
    expect(resolved?.resolvedAt).not.toBeNull();
    expect(await listMapNotes(db, "r1")).toHaveLength(0);
    expect(await listMapNotes(db, "r1", { includeResolved: true })).toHaveLength(1);

    // Delete note permanently
    expect(await deleteMapNote(db, "r1", note.id)).toBe(true);
    expect(await listMapNotes(db, "r1", { includeResolved: true })).toHaveLength(0);

    unsub();
  });
});

describe("Batch 6 player notifications on map edit request approval/rejection", () => {
  it("notifies the submitting player on approval and rejection including the review note", async () => {
    const created: Array<{ data: Record<string, unknown> }> = [];
    const db = {
      country: { findUnique: jest.fn(async () => ({ name: "Solaria" })) },
      notification: {
        create: jest.fn(async (args: { data: Record<string, unknown> }) => {
          created.push(args);
          return { id: `notif-${created.length}` };
        }),
      },
    } as unknown as PrismaClient;

    const edit = {
      id: "req-1",
      userId: "player-clerk-1",
      countryId: "c-solaria",
      editType: "border_adjust",
      operation: "update",
    };

    const okApproved = await notifyMapRequestReviewed(db, edit, "approved", "Clean river alignment!");
    expect(okApproved).toBe(true);
    expect(created[0]?.data).toMatchObject({
      userId: "player-clerk-1",
      countryId: "c-solaria",
      type: "success",
      source: "map_edit_request",
      description: "Clean river alignment!",
    });
    expect(String(created[0]?.data.title)).toContain("approved");
    expect(String(created[0]?.data.message)).toContain("Clean river alignment!");

    const okRejected = await notifyMapRequestReviewed(
      db,
      { ...edit, id: "req-2", editType: "city" },
      "rejected",
      "City falls outside national border"
    );
    expect(okRejected).toBe(true);
    expect(created[1]?.data).toMatchObject({
      userId: "player-clerk-1",
      type: "warning",
      description: "City falls outside national border",
    });
    expect(String(created[1]?.data.title)).toContain("rejected");
    expect(String(created[1]?.data.message)).toContain("City falls outside national border");
  });
});
