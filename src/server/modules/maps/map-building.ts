/**
 * Barrel re-export for server-side world-building modules (Batch 3 + Plan 474).
 */
export { getTerrainUpdateStatus, queueTerrainRebuild } from "./map-building-shared";
export {
  createNationShape,
  deleteNationShape,
  inspectNationShapeDeletion,
  type CreateNationShapeInput,
  type NationDeletionPreview,
} from "./map-building-shapes";
export { editRealmCoastline } from "./map-building-coastline";
export { transformSelectedNations, type TransformAreaInput } from "./map-building-transform";
export { generateTerrainInArea } from "./map-building-terrain";
export {
  applyContinentPatch,
  type ApplyContinentPatchInput,
} from "./map-building-continent";
