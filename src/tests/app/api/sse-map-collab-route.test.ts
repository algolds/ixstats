/** @jest-environment node */
const authMock = jest.fn();
jest.mock("@clerk/nextjs/server", () => ({ auth: () => authMock() }));

const userFindUnique = jest.fn();
const countryFindFirst = jest.fn();
jest.mock("~/server/db", () => ({
  db: {
    user: { findUnique: (a: unknown) => userFindUnique(a) },
    country: { findFirst: (a: unknown) => countryFindFirst(a) },
  },
}));

const findRealmIdBySlug = jest.fn();
const realmMapAccess = jest.fn();
jest.mock("~/server/modules/realms", () => ({
  findRealmIdBySlug: (...a: unknown[]) => findRealmIdBySlug(...a),
  realmMapAccess: (...a: unknown[]) => realmMapAccess(...a),
}));

import { NextRequest } from "next/server";
import { GET } from "~/app/api/sse/map-collab/route";
import { mapUpdateBus } from "~/lib/maps/map-update-bus";

async function readChunks(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  count: number
): Promise<string> {
  const decoder = new TextDecoder();
  let out = "";
  for (let i = 0; i < count; i++) {
    const { done, value } = await reader.read();
    if (done) break;
    out += decoder.decode(value);
  }
  return out;
}

describe("GET /api/sse/map-collab", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    findRealmIdBySlug.mockResolvedValue("realm_a");
    countryFindFirst.mockResolvedValue(null);
  });

  it("rejects unauthenticated requests with 403", async () => {
    authMock.mockResolvedValue({ userId: null });
    const req = new NextRequest("http://localhost/api/sse/map-collab?realm=eurth");
    const res = await GET(req);
    expect(res.status).toBe(403);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });

  it("rejects signed-in users who neither edit the realm nor own a nation in it", async () => {
    authMock.mockResolvedValue({ userId: "clerk_outsider" });
    userFindUnique.mockResolvedValue({
      id: "u_outsider",
      clerkUserId: "clerk_outsider",
      role: { name: "user", level: 100 },
      country: { id: "c_other", realmId: "realm_b" },
    });
    realmMapAccess.mockResolvedValue({ canEdit: false, isFounder: false });
    countryFindFirst.mockResolvedValue(null);

    const req = new NextRequest("http://localhost/api/sse/map-collab?realm=eurth", {
      headers: { "x-forwarded-for": "10.0.0.1" },
    });
    const res = await GET(req);
    expect(res.status).toBe(403);
  });

  it("streams presence (scoped to realm) but hides admin map_notes_changed from nation owners", async () => {
    authMock.mockResolvedValue({ userId: "clerk_owner" });
    userFindUnique.mockResolvedValue({
      id: "u_owner",
      clerkUserId: "clerk_owner",
      role: { name: "user", level: 100 },
      country: { id: "c_own", realmId: "realm_a" },
    });
    realmMapAccess.mockResolvedValue({ canEdit: false, isFounder: false });

    const ac = new AbortController();
    const req = new NextRequest("http://localhost/api/sse/map-collab?realm=eurth", {
      headers: { "x-forwarded-for": "10.0.0.2" },
      signal: ac.signal,
    });
    const res = await GET(req);
    expect(res.status).toBe(200);
    const reader = res.body!.getReader();

    // First chunk: connected event
    const connected = await readChunks(reader, 1);
    expect(connected).toContain("event: connected");
    expect(connected).toContain("realm_a");

    // Admin note event in realm_a must NOT reach a nation owner (canReceiveNotes === false),
    // and presence in realm_b must be filtered out; presence in realm_a must arrive.
    mapUpdateBus.emitNotes({ type: "map_notes_changed", realmId: "realm_a", timestamp: Date.now() });
    mapUpdateBus.emitPresence({
      type: "editor_presence",
      realmId: "realm_b",
      editors: [],
      timestamp: Date.now(),
    });
    mapUpdateBus.emitPresence({
      type: "editor_presence",
      realmId: "realm_a",
      editors: [
        {
          userId: "p1",
          displayName: "Editor",
          realmId: "realm_a",
          featureId: null,
          countryId: null,
          nationName: null,
          reshaping: false,
          updatedAt: Date.now(),
        },
      ],
      timestamp: Date.now(),
    });

    const next = await readChunks(reader, 1);
    expect(next).toContain("event: editor_presence");
    expect(next).toContain('"userId":"p1"');
    expect(next).not.toContain("map_notes_changed");
    expect(next).not.toContain("realm_b");

    ac.abort();
    await reader.cancel();
  });

  it("streams both presence and map_notes_changed to realm map editors", async () => {
    authMock.mockResolvedValue({ userId: "clerk_editor" });
    userFindUnique.mockResolvedValue({
      id: "u_editor",
      clerkUserId: "clerk_editor",
      role: { name: "user", level: 100 },
      country: null,
    });
    realmMapAccess.mockResolvedValue({ canEdit: true, isFounder: true });

    const ac = new AbortController();
    const req = new NextRequest("http://localhost/api/sse/map-collab?realm=eurth", {
      headers: { "x-forwarded-for": "10.0.0.3" },
      signal: ac.signal,
    });
    const res = await GET(req);
    expect(res.status).toBe(200);
    const reader = res.body!.getReader();

    await readChunks(reader, 1); // connected
    mapUpdateBus.emitNotes({ type: "map_notes_changed", realmId: "realm_a", timestamp: Date.now() });

    const noteChunk = await readChunks(reader, 1);
    expect(noteChunk).toContain("event: map_notes_changed");
    expect(noteChunk).toContain('"realmId":"realm_a"');

    ac.abort();
    await reader.cancel();
  });

  it("enforces per-IP stream cap and releases slots on abort", async () => {
    authMock.mockResolvedValue({ userId: "clerk_editor" });
    userFindUnique.mockResolvedValue({
      id: "u_editor",
      clerkUserId: "clerk_editor",
      role: { name: "user", level: 100 },
      country: null,
    });
    realmMapAccess.mockResolvedValue({ canEdit: true, isFounder: true });

    const ip = "10.0.0.99";
    const controllers: AbortController[] = [];
    for (let i = 0; i < 4; i++) {
      const ac = new AbortController();
      controllers.push(ac);
      const res = await GET(
        new NextRequest("http://localhost/api/sse/map-collab?realm=eurth", {
          headers: { "x-real-ip": ip },
          signal: ac.signal,
        })
      );
      expect(res.status).toBe(200);
    }

    const fifth = await GET(
      new NextRequest("http://localhost/api/sse/map-collab?realm=eurth", {
        headers: { "x-real-ip": ip },
      })
    );
    expect(fifth.status).toBe(429);
    expect(fifth.headers.get("Retry-After")).toBe("30");

    // Releasing one stream frees the slot
    controllers[0]!.abort();
    const ac6 = new AbortController();
    const sixth = await GET(
      new NextRequest("http://localhost/api/sse/map-collab?realm=eurth", {
        headers: { "x-real-ip": ip },
        signal: ac6.signal,
      })
    );
    expect(sixth.status).toBe(200);

    ac6.abort();
    for (const c of controllers.slice(1)) c.abort();
  });
});
