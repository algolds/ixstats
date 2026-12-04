import type { PrismaClient } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import { ALL_REALMS, realmScopeInput } from "~/lib/realms/realm-ids";
import { MAP_POWER_LABELS, type MapOfficerPower } from "~/lib/realms/realm-region";
import {
  findRealmIdBySlug,
  isSiteAdmin,
  realmMapAccess,
  resolveViewerRealmId,
  type RealmActor,
} from "~/server/modules/realms";

export { realmScopeInput };

export function viewerRealmId(
  ctx: {
    db: Pick<PrismaClient, "realm">;
    headers?: Headers;
    user?: (Partial<RealmActor> & { country?: { realmId?: string | null } | null }) | null;
  },
  realmSlug?: string
): Promise<string> {
  const viewer = ctx.user?.id && ctx.user.clerkUserId ? (ctx.user as RealmActor) : null;
  const previewToken = ctx.headers?.get("x-map-preview-token") ?? undefined;
  return resolveViewerRealmId(ctx.db, {
    realmSlug,
    activeRealmId: ctx.user?.country?.realmId,
    viewer,
    previewToken,
  });
}

/**
 * The realm a mutation names by slug, resolved strictly: an unknown slug, or a draft the caller can't see, is
 * NOT_FOUND rather than the viewer's fallback realm, so a typo never writes to Ixnay.
 */
export async function mutationRealmId(
  ctx: { db: Pick<PrismaClient, "realm">; user?: Partial<RealmActor> | null },
  realmSlug: string
): Promise<string> {
  const viewer = ctx.user?.id && ctx.user.clerkUserId ? (ctx.user as RealmActor) : null;
  const realmId = await findRealmIdBySlug(ctx.db, realmSlug, viewer);
  if (!realmId) throw new TRPCError({ code: "NOT_FOUND", message: "Realm not found" });
  return realmId;
}

/**
 * The `where` fragment of a realm-scoped listing: the viewer's realm, or no filter (every realm) when a
 * site admin passes "*". A non-admin's "*" is ignored — they get their own realm.
 */
export async function realmWhere(
  ctx: {
    db: Pick<PrismaClient, "realm">;
    user?: (RealmActor & { country?: { realmId?: string | null } | null }) | null;
  },
  realmSlug?: string
): Promise<{ realmId?: string }> {
  if (realmSlug !== ALL_REALMS) return { realmId: await viewerRealmId(ctx, realmSlug) };
  return ctx.user && isSiteAdmin(ctx.user) ? {} : { realmId: await viewerRealmId(ctx) };
}

/**
 * The realm a world-mode map editor works in (`?realm=`, else the viewer's realm), once the caller may edit its
 * map: site admins anywhere, a realm's founder and its officers holding the `map` power in that realm only
 * (`canEditRealmMap`). Explicit unknown slugs throw NOT_FOUND rather than falling back to Ixnay.
 */
export async function editableMapRealmId(
  ctx: {
    db: Pick<PrismaClient, "realm">;
    user?: (Partial<RealmActor> & { country?: { realmId?: string | null } | null }) | null;
  },
  realmSlug?: string
): Promise<string> {
  const realmId = realmSlug
    ? await mutationRealmId(ctx, realmSlug)
    : await viewerRealmId(ctx, undefined);
  const actor = ctx.user?.id && ctx.user.clerkUserId ? (ctx.user as RealmActor) : null;
  const access = await realmMapAccess(ctx.db, actor, realmId);
  if (!access.canEdit) {
    throw new TRPCError({
      code: actor ? "FORBIDDEN" : "UNAUTHORIZED",
      message: access.reason ?? "You can't edit this map",
    });
  }
  return realmId;
}

/**
 * Resolves the realm and enforces a specific granular map officer power (Batch 5).
 * Site admins and the realm founder pass automatically; officers must hold the named power.
 * Explicit unknown slugs throw NOT_FOUND rather than falling back to Ixnay.
 */
export async function requireMapPowerRealmId(
  ctx: Parameters<typeof editableMapRealmId>[0],
  realmSlug: string | undefined,
  power: MapOfficerPower
): Promise<string> {
  const realmId = realmSlug
    ? await mutationRealmId(ctx, realmSlug)
    : await viewerRealmId(ctx, undefined);
  const actor = ctx.user?.id && ctx.user.clerkUserId ? (ctx.user as RealmActor) : null;
  const access = await realmMapAccess(ctx.db, actor, realmId);
  const allowed = access.mapPowers ? access.mapPowers[power] : access.canEdit;
  if (!allowed) {
    throw new TRPCError({
      code: actor ? "FORBIDDEN" : "UNAUTHORIZED",
      message:
        access.reason && !access.canEdit
          ? access.reason
          : `You need the "${MAP_POWER_LABELS[power]}" permission from the realm founder to do this`,
    });
  }
  return realmId;
}
