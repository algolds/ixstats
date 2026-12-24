/**
 * tRPC Middlewares
 * Authentication, authorization, rate limiting, logging, caching, and validation.
 */

import * as z from "zod";
import { withIiwikiFeature, type IiwikiFeature } from "~/lib/wiki-os/iiwiki-switch";
import { runInMapChangeGroup } from "~/server/modules/maps/map-change-group";
import { t } from "./init";
import { rateLimiter } from "~/lib/cache";
import { isDatabaseReadOnly } from "~/server/db";
import { isSystemOwner } from "~/lib/auth";
import { hasPremiumTier, isBetaTesterRole } from "~/lib/auth/premium";
import { isAdminRole } from "~/lib/auth/admin-rule";
import type { Country, PrismaClient } from "@prisma/client";
import {
  getRoleName,
  hasCountryWriteAccess,
  isPrivilegedCountryWriter,
} from "~/server/shared/country-authorization";
import { realmMapAccess } from "~/server/modules/realms/realms.map-access";
import type { RealmActor } from "~/server/modules/realms/realms.access";
import { touchLastSeen } from "./last-seen";
import { isPlayAsMoneyPath } from "./impersonation";
import {
  UnauthorizedError,
  ForbiddenError,
  InternalError,
  RateLimitError,
  ValidationError,
  SecurityError,
} from "~/lib/app-error";
import { createCacheMiddlewareFactory, cacheConfigs, cacheRealmKey } from "~/lib/cache";
import { ALL_REALMS, realmScopeInput, UNPUBLISHED_REALM_STATUSES } from "~/lib/realms/realm-ids";
import { assertCountryRealmReadable } from "./realm-scope";

const VERBOSE = process.env.TRPC_VERBOSE === "true";

/**
 * Timing middleware for procedure execution diagnostics.
 */
/** Tags a procedure's IIWiki calls with their IIWiki switch feature (iiwiki-switch.ts), so the switch can refuse them. */
export const iiwikiFeatureMiddleware = (feature: IiwikiFeature) =>
  t.middleware(({ next }) => withIiwikiFeature(feature, () => next()));

export const timingMiddleware = t.middleware(async ({ next, path }) => {
  const start = Date.now();
  const result = await next();
  const end = Date.now();
  const duration = end - start;
  if (duration > 500) {
    console.log(`[TRPC] ${path} took ${duration}ms to execute`);
  }
  return result;
});

/**
 * Authentication middleware - Validates Clerk authentication
 */
export const authMiddleware = t.middleware(async ({ ctx, next, path }) => {
  if (!ctx.auth?.userId) {
    console.warn(
      `[AUTH_MIDDLEWARE] Unauthenticated access attempt to: ${path || "unknown"}, ` +
        `IP: ${ctx.headers.get("x-forwarded-for") || ctx.headers.get("x-real-ip") || "unknown"}`
    );
    throw new UnauthorizedError("Authentication required. Please sign in to access this resource.");
  }

  if (!ctx.user) {
    console.error(
      `[AUTH_MIDDLEWARE] User ${ctx.auth.userId} authenticated with Clerk but not found in database. ` +
        `This may indicate a first-time login that failed to create a user record.`
    );
    throw new UnauthorizedError(
      "User account not found in system. Please try logging out and logging back in. " +
        "If the issue persists, contact support."
    );
  }

  touchLastSeen(ctx.db, ctx.user);

  return next({
    ctx: {
      ...ctx,
      auth: ctx.auth,
      user: ctx.user,
    },
  });
});

/** A nation the caller may act as the owner of, besides their own (`countryId` in the raw input), or null. */
type CountryGrant = (
  ctx: { db: PrismaClient; user: RealmActor & { countryId?: string | null } },
  rawInput: unknown
) => Promise<Country | null>;

/**
 * The realm's map editors (realmMapAccess: the founder, map officers) act as the owner of an unclaimed nation in
 * their own realm: its map features (cities, labels, POIs, peaks, rivers, lakes, subdivisions). Ixnay stays with
 * site admins; owner-level limits (editableByOwner, upload ownership) still apply.
 */
const unclaimedNationOfMapEditor: CountryGrant = async ({ db, user }, rawInput) => {
  const countryId = (rawInput as { countryId?: unknown } | null | undefined)?.countryId;
  if (typeof countryId !== "string" || countryId === user.countryId) return null;
  const country = await db.country.findUnique({ where: { id: countryId } });
  if (!country || country.ownerUserId) return null;
  return (await realmMapAccess(db, user, country.realmId)).canEdit ? country : null;
};

/**
 * Country ownership middleware - Validates user owns a country (or, with `grant`, may act as the owner of the
 * nation the input names)
 */
const ownerMiddleware = (grant?: CountryGrant) =>
  t.middleware(async ({ ctx, next, path, getRawInput }) => {
    if (!ctx.auth?.userId || !ctx.user) {
      throw new Error("UNAUTHORIZED: Authentication required");
    }

    // No impersonation-specific handling needed here: while playing as another user this
    // evaluates the *target* (the intended play-as behavior), `ctx.auth.userId` is the target's ID
    // (impersonation.ts rebuilds `auth` without spreading), and decidePlayAs already guarantees the
    // target cannot outrank the impersonator or carry the impersonator's session claims.
    const userRole = getRoleName(ctx.user, ctx.auth?.sessionClaims);
    const isAdmin = isPrivilegedCountryWriter(ctx.auth.userId, userRole);
    if (isAdmin) {
      return next({
        ctx: {
          ...ctx,
          auth: ctx.auth,
          user: ctx.user,
          country: null,
        },
      });
    }

    const granted =
      grant && (await grant({ db: ctx.db, user: ctx.user as RealmActor }, await getRawInput()));
    if (granted) {
      return next({ ctx: { ...ctx, auth: ctx.auth, user: ctx.user, country: granted } });
    }

    if (!ctx.user.countryId) {
      console.warn(
        `[COUNTRY_OWNERSHIP] User ${ctx.auth.userId} attempted to access country-specific endpoint without a linked country: ${path || "unknown"}`
      );
      throw new ForbiddenError(
        "Country ownership required. You must create or claim a country before accessing this feature. " +
          "Visit the Country Builder to get started."
      );
    }

    const country =
      (ctx.user as any).country ||
      (await ctx.db.country.findUnique({
        where: { id: ctx.user.countryId },
      }));

    if (!country) {
      console.error(
        `[COUNTRY_OWNERSHIP] User ${ctx.auth.userId} has countryId ${ctx.user.countryId} but country record not found in database`
      );
      throw new InternalError(
        "Your linked country could not be found in the database. " +
          "This may indicate a data integrity issue. Please contact support."
      );
    }

    return next({
      ctx: {
        ...ctx,
        auth: ctx.auth,
        user: ctx.user,
        country,
      },
    });
  });

export const countryOwnerMiddleware = ownerMiddleware();
export const mapFeatureOwnerMiddleware = ownerMiddleware(unclaimedNationOfMapEditor);

export interface RateLimitOptions {
  max: number;
  windowMs: number;
  /** Bucket name; `perProcedure` gives each procedure its own bucket under this prefix. */
  namespace?: string;
  perProcedure?: boolean;
}

/**
 * Counts one call of `path` by `identifier` against the bucket `options` names; throws RateLimitError past its limit.
 * For a procedure whose limit depends on its input (call it from a `.use()` after `.input()`); otherwise use
 * `createRateLimitMiddleware`.
 */
export async function enforceRateLimit(
  identifier: string,
  path: string,
  options: RateLimitOptions
): Promise<void> {
  if (!rateLimiter.isEnabled()) return;

  const base = options.namespace || "default";
  const namespace = options.perProcedure ? `${base}:${path}` : base;

  const result = await rateLimiter.check(identifier, namespace, {
    maxRequests: options.max,
    windowMs: options.windowMs,
  });

  if (!result.success) {
    console.warn(
      `[RATE_LIMIT] ${identifier} exceeded ${options.max} requests per ${options.windowMs}ms limit for ${path} (namespace: ${namespace})`
    );
    throw new RateLimitError(
      `Too many requests. Maximum ${options.max} requests per ${options.windowMs / 1000} seconds. Try again at ${result.resetAt.toISOString()}`,
      result.resetAt
    );
  }

  const warningThreshold = Math.max(5, Math.floor(options.max * 0.2));
  if (result.remaining < warningThreshold) {
    console.warn(
      `[RATE_LIMIT] ${identifier} on ${path}: ${result.remaining} of ${options.max} requests remaining (namespace: ${namespace})`
    );
  }
}

export const createRateLimitMiddleware = (options: RateLimitOptions) => {
  return t.middleware(async ({ ctx, next, path }) => {
    await enforceRateLimit(ctx.rateLimitIdentifier, path, options);
    return next();
  });
};

export const rateLimitMiddleware = createRateLimitMiddleware({
  max: 100,
  windowMs: 60000,
  namespace: "default",
});

function auditSecurityLevel(path: string, isMutation: boolean) {
  if (path.includes("execute")) return "HIGH";
  return isMutation || path.includes("Intelligence") ? "MEDIUM" : "LOW";
}

function buildAuditEntry(
  ctx: {
    auth?: { userId?: string | null } | null;
    user?: { countryId?: string | null } | null;
    headers?: Headers;
    impersonatorId?: string;
  },
  call: {
    path: string;
    type: string;
    input: unknown;
    duration: number;
    failure: unknown;
    securityLevel: string;
  }
) {
  const { input, failure } = call;
  const failed = failure !== null && failure !== undefined;
  return {
    timestamp: new Date().toISOString(),
    userId: ctx.auth?.userId || "anonymous",
    action: call.path,
    method: "tRPC",
    type: call.type,
    success: !failed,
    duration: call.duration,
    errorMessage: failed ? (failure instanceof Error ? failure.message : String(failure)) : null,
    countryId: (input as { countryId?: string } | null)?.countryId || ctx.user?.countryId || null,
    userAgent: ctx.headers?.get("user-agent")?.slice(0, 200) || null,
    ip: ctx.headers?.get("cf-connecting-ip") || ctx.headers?.get("x-real-ip") || null,
    inputSummary: input && typeof input === "object" ? Object.keys(input).join(",") : null,
    securityLevel: call.securityLevel,
    impersonatorId: ctx.impersonatorId || null,
  };
}

type AuditEntry = ReturnType<typeof buildAuditEntry>;

async function persistAuditLog(ctx: { db: typeof import("~/server/db").db }, entry: AuditEntry) {
  try {
    await ctx.db.auditLog.create({
      data: {
        userId: entry.userId,
        action: entry.action,
        entityType: "trpc_admin",
        ipAddress: entry.ip,
        userAgent: entry.userAgent,
        details: JSON.stringify({
          method: entry.method,
          type: entry.type,
          duration: entry.duration,
          securityLevel: entry.securityLevel,
          ip: entry.ip,
          userAgent: entry.userAgent,
          countryId: entry.countryId,
          inputSummary: entry.inputSummary,
          impersonatorId: entry.impersonatorId,
        }),
        success: entry.success,
        error: entry.errorMessage,
        timestamp: new Date(),
      },
    });
  } catch (dbError) {
    console.error("[AUDIT_DB] Failed to persist audit log:", dbError);
  }
}

/**
 * Audit log for admin procedures (applied in `adminProcedure`, after the admin check).
 *
 * tRPC v11 `next()` resolves `{ ok: false, error }` instead of throwing when the procedure fails,
 * so the outcome is read from the result; a throw is still handled for safety. Every admin
 * mutation, every failed call and every HIGH-sensitivity path is written to `AuditLog`
 * (skipped in read-only mode). The IP comes from trusted headers only (see
 * resolveRateLimitIdentifier), never the client-controlled `x-forwarded-for`.
 */
export const auditLogMiddleware = t.middleware(async ({ ctx, next, path, input, type }) => {
  const startTime = Date.now();
  let result: Awaited<ReturnType<typeof next>> | undefined;
  let thrown: unknown = null;

  try {
    result = await next();
    return result;
  } catch (err) {
    thrown = err;
    throw err;
  } finally {
    const duration = Date.now() - startTime;
    if (duration > 500) {
      console.log(`[TRPC] ${path} took ${duration}ms to execute`);
    }

    const failure: unknown = thrown ?? (result && !result.ok ? result.error : null);
    const failed = failure !== null && failure !== undefined;
    const isMutation = type === "mutation";
    const securityLevel = auditSecurityLevel(path, isMutation);

    const auditEntry = buildAuditEntry(ctx, {
      path,
      type,
      input,
      duration,
      failure,
      securityLevel,
    });

    if (failed || securityLevel === "HIGH") {
      console.error("[SECURITY_AUDIT]", auditEntry);
    } else if (VERBOSE) {
      console.log("[AUDIT]", auditEntry);
    }

    if (isMutation || failed || securityLevel === "HIGH") {
      if (!isDatabaseReadOnly) await persistAuditLog(ctx, auditEntry);
      else if (VERBOSE) console.log("[AUDIT_DB] Skipping database write (read-only mode)");
    }
  }
});

export const premiumMiddleware = t.middleware(async ({ ctx, next }) => {
  if (!ctx.auth?.userId || !ctx.user) {
    throw new Error("UNAUTHORIZED: Authentication required");
  }

  const membershipTier = ctx.user.membershipTier || "basic";
  // hasPremiumTier also honours NEXT_PUBLIC_PREMIUM_FOR_ALL (test builds). Beta testers and
  // staff/admin/owner roles (isBetaTesterRole), plus the system owner, are admitted too. This
  // gate fronts the whole premiumProcedure surface, not just Defense: initiating PvP/PvNPC
  // conflicts, operations, military asset CRUD and the Defense pages. The map editor is free
  // (its writes are owner-checked, not premium). Granting the beta role therefore grants all
  // of those, matching the client.
  const isPremium =
    hasPremiumTier(membershipTier) ||
    isSystemOwner(ctx.auth.userId) ||
    isBetaTesterRole(ctx.user.role?.name, ctx.user.role?.level);

  if (!isPremium) {
    console.warn(
      `[PREMIUM_ACCESS_DENIED] User ${ctx.auth.userId} (tier: ${membershipTier}) attempted premium content access`
    );
    throw new ForbiddenError("MyCountry Premium membership required");
  }

  if (VERBOSE) {
    console.log(`[PREMIUM_ACCESS] Premium user ${ctx.auth.userId} accessing premium content`);
  }

  return next({
    ctx: {
      ...ctx,
      auth: ctx.auth,
      user: ctx.user,
      isPremium: true,
    },
  });
});

export const adminMiddleware = t.middleware(async ({ ctx, next }) => {
  if (!ctx.auth?.userId || !ctx.user) {
    throw new UnauthorizedError("Authentication required");
  }

  // Admin rights are dropped while impersonating another user (play-as mode). The impersonated
  // user's own role/permissions are still evaluated normally by everything below this check —
  // only *admin*-gated procedures are blocked outright. See src/server/api/trpc/impersonation.ts.
  if (ctx.impersonatorId) {
    throw new ForbiddenError(
      "Admin actions are disabled while playing as another user. Exit play-as mode first."
    );
  }

  const user = ctx.user;

  if (isSystemOwner(ctx.auth.userId)) {
    if (VERBOSE) {
      console.log(
        `[ADMIN_MIDDLEWARE] System owner detected: ${ctx.auth.userId} - bypassing role checks`
      );
    }
    return next({ ctx: { ...ctx, user } });
  }

  if (!user.role) {
    console.error(
      `[ADMIN_MIDDLEWARE] User ${ctx.auth.userId} has no role assigned (roleId: ${user.roleId}).`
    );
    throw new ForbiddenError(
      "Your account has no assigned role. Please contact support. " +
        `(User ID: ${ctx.auth.userId.substring(0, 8)}...)`
    );
  }

  if (!isAdminRole(user.role)) {
    const roleLevel = user.role.level;
    const roleName = user.role.name;
    console.warn(
      `[ADMIN_ACCESS_DENIED] User ${ctx.auth.userId} (role: ${roleName}, level: ${roleLevel}) attempted admin access`
    );
    throw new ForbiddenError(
      `Admin privileges required. Your current role is "${roleName}" (level ${roleLevel}).`
    );
  }

  return next({
    ctx: {
      ...ctx,
      auth: ctx.auth,
      user,
      isAdmin: true,
    },
  });
});

/**
 * Money and card moves are refused while playing as another user (owner decision 2026-10-21): a
 * mutation on a `PLAY_AS_MONEY_ROUTES` path never runs with the target's IxCredits, Sovereigns or
 * cards. Every procedure builder starts with this check, before input parsing; reads stay allowed.
 */
export const playAsMoneyMiddleware = t.middleware(({ ctx, next, path, type }) => {
  if (ctx.impersonatorId && type === "mutation" && isPlayAsMoneyPath(path)) {
    throw new ForbiddenError(
      "Money and card actions are disabled while playing as another user. Exit play-as mode first."
    );
  }
  return next();
});

/** The countries a read names in its input: `countryId`, `countryIds`, or both. */
const namedCountriesInput = z.object({
  countryId: z.string().optional().catch(undefined),
  countryIds: z.array(z.string()).optional().catch(undefined),
});

/**
 * A read that names a country of an unpublished realm is NOT_FOUND, except for the realm's staff, a map-draft
 * preview link and the country's own owner. It runs before the shared caches, so they never answer for it.
 */
export const readableCountryMiddleware = t.middleware(async ({ ctx, next, type, getRawInput }) => {
  if (type !== "query") return next();
  const named = namedCountriesInput.safeParse(await getRawInput());
  if (!named.success) return next();
  const ids = [named.data.countryId, ...(named.data.countryIds ?? [])].filter(
    (id): id is string => !!id && id !== ctx.user?.countryId
  );
  if (ids.length === 0) return next();
  const unpublished = await ctx.db.country.findMany({
    where: { id: { in: ids }, realm: { status: { in: [...UNPUBLISHED_REALM_STATUSES] } } },
    select: { id: true },
  });
  for (const { id } of unpublished) {
    if (!(await hasCountryWriteAccess(ctx, id))) await assertCountryRealmReadable(ctx, id);
  }
  return next();
});

/** Map change-log entries written in this request share the client's `x-map-change-group` (one undo step). */
export const mapChangeGroupMiddleware = t.middleware(({ ctx, next }) =>
  runInMapChangeGroup(ctx.headers.get("x-map-change-group"), next)
);

export const inputValidationMiddleware = t.middleware(async ({ ctx, next, input, path }) => {
  if (!path.includes("execute") && !path.includes("Action")) {
    return next();
  }

  const inputStr = JSON.stringify(input);
  const suspiciousPatterns = [
    /<script/i,
    /javascript:/i,
    /on\w+\s*=/i,
    /union\s+select/i,
    /drop\s+table/i,
    /exec\s*\(/i,
  ];

  for (const pattern of suspiciousPatterns) {
    if (pattern.test(inputStr)) {
      console.error(
        `[SECURITY] Suspicious input detected from user ${ctx.auth?.userId}: ${pattern}`
      );
      throw new SecurityError("Invalid input detected");
    }
  }

  if (inputStr.length > 10000) {
    throw new ValidationError("Input too large");
  }

  return next();
});

export const standardMutationRateLimit = createRateLimitMiddleware({
  max: 60,
  windowMs: 60000,
  namespace: "mutations",
});

export const lightMutationRateLimit = createRateLimitMiddleware({
  max: 100,
  windowMs: 60000,
  namespace: "light_mutations",
});

/**
 * 60 calls a minute per user for each mutation separately (M0 #19). It stops anyone hammering
 * one endpoint without putting a busy editing session, spread over many mutations, under a
 * single shared cap the way the "light_mutations" bucket does.
 */
export const perProcedureMutationRateLimit = createRateLimitMiddleware({
  max: 60,
  windowMs: 60000,
  namespace: "mutation",
  perProcedure: true,
});

export const readOnlyRateLimit = createRateLimitMiddleware({
  max: 120,
  windowMs: 60000,
  namespace: "queries",
});

// Until plan 340 the limiter ignored per-procedure limits and every namespace got the env default
// (100/min). Keep that effective ceiling for the 49 public procedures on this tier rather than
// silently tightening it to the 30/min that was declared but never enforced.
export const publicRateLimit = createRateLimitMiddleware({
  max: 100,
  windowMs: 60000,
  namespace: "public",
});

/**
 * Article reads (`wikios.getArticleHtml`): their own bucket, `wiki_read`, 600 requests a minute per
 * client. A reader who hover-prefetches links, or a page that opens a dozen previews, would run through
 * the shared 100/min `public` bucket and then be told that pages that exist are missing.
 */
export const wikiReadRateLimit = createRateLimitMiddleware({
  max: 600,
  windowMs: 60000,
  namespace: "wiki_read",
});

/**
 * Cached reads. The key carries the viewer's realm unless it is Ixnay (ruling E-q), because realm-scoped
 * listings fall back to it when the input names none. An all-realms read ("*") is never cached: whether
 * "*" applies depends on the caller being a site admin (ruling E-o).
 */
function realmAwareCacheMiddleware(config: keyof typeof cacheConfigs) {
  return t.middleware(async ({ ctx, next, path, type, getRawInput }) => {
    const rawInput = await getRawInput();
    const scope = realmScopeInput.safeParse(rawInput);
    if (scope.success && scope.data.realm === ALL_REALMS) return next();
    // Never serve or populate shared Redis cache for private map-draft preview tokens or draft slugs.
    if (
      ctx.headers?.get("x-map-preview-token") ||
      (scope.success && scope.data.realm?.startsWith("draft-"))
    ) {
      return next();
    }
    const entityScoped =
      typeof rawInput === "object" &&
      rawInput !== null &&
      ("countryId" in rawInput || "pinId" in rawInput);
    const realmKey = cacheRealmKey({
      activeRealmId: ctx.user?.country?.realmId ?? undefined,
      realmSlug: scope.success ? scope.data.realm : undefined,
      userId: ctx.auth?.userId ?? undefined,
      entityScoped,
    });
    const cacheFactory = createCacheMiddlewareFactory(cacheConfigs[config]);
    return cacheFactory({ ctx, path, type, input: rawInput, next, realmKey });
  });
}

export const standardCacheMiddleware = realmAwareCacheMiddleware("standard");

export const staticCacheMiddleware = realmAwareCacheMiddleware("static");

export const userCacheMiddleware = realmAwareCacheMiddleware("userSpecific");
