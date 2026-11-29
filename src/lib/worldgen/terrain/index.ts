/** The public API of terrain synthesis. */
export { bandBaseField, bandLimitsAt, clampToBands, landFloor, levelAt } from "./band-field";
export { carveChannels, traceRivers } from "./channels";
export type { Channels, RiverConflict, RiverLine } from "./channels";
export { CEILING_TOLERANCE, fillDepressions } from "./depressions";
export type { Basin } from "./depressions";
export { DEFAULT_EROSION, erode } from "./erosion";
export type { ErosionParams } from "./erosion";
export { buildFlow, neighbours, pixelSize } from "./flow";
export type { FlowGraph } from "./flow";
export { measureTerrain } from "./quality";
export type { TerrainQuality } from "./quality";
export { addSphereDetail } from "./sphere-detail";
export { synthesizeTerrain } from "./synthesize";
export type { SynthesisInput, SynthesisOptions, SynthesisResult } from "./synthesize";
