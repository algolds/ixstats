/**
 * Authenticated SSE endpoint for live map editor collaboration (`editor_presence` and
 * `map_notes_changed`). Only signed-in users authorized to edit the requested realm (or a
 * nation within it) may subscribe, and events are strictly scoped to that single realm.
 */
import { auth } from "@clerk/nextjs/server";
import { NextRequest } from "next/server";
import { mapUpdateBus } from "~/lib/maps/map-update-bus";
import { db } from "~/server/db";
import {
  findRealmIdBySlug,
  realmMapAccess,
  type RealmActor,
} from "~/server/modules/realms";
import { DEFAULT_REALM_ID } from "~/lib/realms/realm-ids";
import { resolveSourceRealmIdForDraft } from "~/server/modules/maps/map-draft-guard";
import { createStreamLimiter } from "../map-updates/connection-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const KEEPALIVE_INTERVAL = 15_000;
const collabStreams = createStreamLimiter(200, 4);

async function authorizeCollabViewer(realmParam: string | null): Promise<{
  realmId: string;
  notesRealmId: string;
  canReceiveNotes: boolean;
} | null> {
  const { userId } = await auth();
  if (!userId) return null;
  const user = await db.user.findUnique({
    where: { clerkUserId: userId },
    select: {
      id: true,
      clerkUserId: true,
      role: { select: { name: true, level: true } },
      country: { select: { id: true, realmId: true } },
    },
  });
  if (!user) return null;
  const actor: RealmActor = user;

  const realmId = realmParam
    ? await findRealmIdBySlug(db, realmParam, user)
    : (user.country?.realmId ?? DEFAULT_REALM_ID);
  if (!realmId) return null;

  const access = await realmMapAccess(db, actor, realmId);
  if (access.canEdit) {
    const notesRealmId = await resolveSourceRealmIdForDraft(db, realmId);
    return { realmId, notesRealmId, canReceiveNotes: true };
  }
  const ownsNationInRealm =
    user.country?.realmId === realmId ||
    Boolean(
      await db.country.findFirst({
        where: { ownerUserId: user.id, realmId },
        select: { id: true },
      })
    );
  if (!ownsNationInRealm) return null;
  return { realmId, notesRealmId: realmId, canReceiveNotes: false };
}

export async function GET(request: NextRequest) {
  const realmParam = request.nextUrl.searchParams.get("realm");
  const authorized = await authorizeCollabViewer(realmParam);
  if (!authorized) {
    return Response.json(
      { error: "Unauthorized" },
      { status: 403, headers: { "Cache-Control": "no-store" } }
    );
  }

  const slot = collabStreams.acquire(request.headers);
  if (!slot.ok) {
    return Response.json(
      { error: slot.error },
      { status: slot.status, headers: { "Retry-After": "30", "Cache-Control": "no-store" } }
    );
  }

  const { realmId, notesRealmId, canReceiveNotes } = authorized;
  const signal = request.signal;
  const encoder = new TextEncoder();
  let closed = false;
  let cleanup = slot.release;

  const stream = new ReadableStream({
    start(controller) {
      const safeEnqueue = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          cleanup();
        }
      };

      safeEnqueue(`event: connected\ndata: ${JSON.stringify({ ok: true, realmId })}\n\n`);

      const unsubPresence = mapUpdateBus.subscribePresence((event) => {
        if (closed || event.realmId !== realmId) return;
        safeEnqueue(`event: editor_presence\ndata: ${JSON.stringify(event)}\n\n`);
      });

      const unsubNotes = canReceiveNotes
        ? mapUpdateBus.subscribeNotes((event) => {
            if (closed || (event.realmId !== realmId && event.realmId !== notesRealmId)) return;
            safeEnqueue(`event: map_notes_changed\ndata: ${JSON.stringify(event)}\n\n`);
          })
        : () => undefined;

      const keepalive = setInterval(() => {
        safeEnqueue(`: keepalive\n\n`);
      }, KEEPALIVE_INTERVAL);

      cleanup = () => {
        if (closed) return;
        closed = true;
        slot.release();
        clearInterval(keepalive);
        unsubPresence();
        unsubNotes();
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      };

      signal.addEventListener("abort", cleanup, { once: true });
      if (signal.aborted) cleanup();
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "private, no-cache, no-transform, no-store",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
