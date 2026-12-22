/**
 * Barrel re-export for server-side world-building modules (Batch 3 + Plan 474).
 */
export { getTerrainUpdateStatus, queueTerrainRebuild } from "./map-building-shared";
export {
  createNationShape,
  deleteNationShape,
  inspectNationShapeDeletion
} from "./map-building-shapes";
export { editRealmCoastline } from "./map-building-coastline";
export { transformSelectedNations } from "./map-building-transform";
export { generateTerrainInArea } from "./map-building-terrain";
export {
  applyContinentPatch
} from "./map-building-continent";
