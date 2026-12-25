/**
 * Geo Editor router — split across files by domain (2026-06-13) and recombined here.
 *
 * mergeRouters preserves every procedure at the top level, so the public API path
 * `api.geoEditor.*` is byte-identical to the former monolith — no call sites change,
 * and root.ts (which imports `./routers/geo/editor`) resolves to this index unchanged.
 *
 * Domains:
 *  - linkage:    feature ↔ country linking, feature properties, linkage validation/repair
 *  - queue:      edit-request review queue (approve/reject) and per-country edit history
 *  - borders:    border editor sessions, drafts, submit, split/merge
 *  - mapImport:   background realm map imports (PNG, SVG, GeoJSON), dry runs, apply and rollback
 *  - history:     the realm map's change log and guarded revert
 *  - drafts:      named private realm map drafts, preview links, three-way merge & publish
 *  - checkpoints: full realm map snapshots (10 max), revertable restore & compare-over-time
 *  - building:    draw nation, delete shape, recolour, coastline editing, area transform & local terrain
 *  - output:      saved realm map styles & default view selection
 *  - sync:        two-way nation identity, measured facts, auto wiki links & whole-map GeoJSON export
 *  - collab:      live editor presence, reshape soft-locks & realm-admin map notes
 *  - climate:     places where a drawn climate zone looks unlikely
 */
import { mergeRouters } from "~/server/api/trpc";
import { geoEditorLinkageRouter } from "./linkage";
import { geoEditorQueueRouter } from "./queue";
import { geoEditorBordersRouter } from "./borders";
import { geoEditorMapImportRouter } from "./map-import";
import { geoEditorHistoryRouter } from "./history";
import { geoEditorDraftsRouter } from "./drafts";
import { geoEditorCheckpointsRouter } from "./checkpoints";
import { geoEditorBuildingRouter } from "./building";
import { geoEditorDrainageRouter } from "./drainage";
import { geoEditorOutputRouter } from "./output";
import { geoEditorSyncRouter } from "./sync";
import { geoEditorCollabRouter } from "./collab";
import { geoEditorClimateRouter } from "./climate";

export const geoEditorRouter = mergeRouters(
  geoEditorLinkageRouter,
  geoEditorQueueRouter,
  geoEditorBordersRouter,
  geoEditorMapImportRouter,
  geoEditorHistoryRouter,
  geoEditorDraftsRouter,
  geoEditorCheckpointsRouter,
  geoEditorBuildingRouter,
  geoEditorDrainageRouter,
  geoEditorOutputRouter,
  geoEditorSyncRouter,
  geoEditorCollabRouter,
  geoEditorClimateRouter
);
