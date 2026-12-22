/**
 * tRPC Server Primitives
 * Modular entry point for tRPC router definitions, contexts, and procedure builders.
 */

export { createTRPCContext } from "./context";

// Core tRPC initialization & Router factories
export { createCallerFactory, createTRPCRouter, mergeRouters } from "./init";

export { createRateLimitMiddleware, enforceRateLimit, userCacheMiddleware } from "./middleware";

// Procedure builders
export {
  publicProcedure,
  protectedProcedure,
  premiumProcedure,
  adminProcedure,
  standardMutationCountryOwnerProcedure,
  mapFeatureOwnerProcedure,
  standardMutationMapFeatureOwnerProcedure,
  lightMutationProcedure,
  rateLimitedMutationProcedure,
  premiumMutationProcedure,
  rateLimitedPublicProcedure,
  readOnlyProcedure,
  publicReadOnlyProcedure,
  wikiReadProcedure,
  cachedPublicProcedure,
  cachedStaticProcedure,
} from "./procedures";
