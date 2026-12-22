/**
 * Economic Archetypes router — split across files by access tier (2026-06-13) and recombined here.
 *
 * mergeRouters preserves every procedure at the top level, so the public API path
 * `api.economicArchetypes.*` is byte-identical to the former monolith — no call sites change.
 *
 * Domains:
 *  - public: read endpoints (getAllArchetypes, getArchetypeById,
 *            getArchetypesByCategory)
 *  - admin:  CRUD (createArchetype, updateArchetype, deleteArchetype)
 */
import { mergeRouters } from "~/server/api/trpc";
import { economicArchetypesPublicRouter } from "./public";
import { economicArchetypesAdminRouter } from "./admin";

export const economicArchetypesRouter = mergeRouters(
  economicArchetypesPublicRouter,
  economicArchetypesAdminRouter
);
