/**
 * Tax system router — split across files by domain (2026-06-13) and recombined here.
 *
 * mergeRouters preserves every procedure at the top level, so the public API path
 * `api.taxSystem.*` is byte-identical to the former monolith — no call sites change.
 *
 * Domains:
 *  - crud:         tax-system persistence (create, update, delete, getByCountryId, autosave)
 */
import { mergeRouters } from "~/server/api/trpc";
import { taxSystemCrudRouter } from "./crud";

export const taxSystemRouter = mergeRouters(taxSystemCrudRouter);
