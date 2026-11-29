/** The public API of terrain synthesis. */
export { synthesizeTerrain } from "./synthesize";
export type { SynthesisInput, SynthesisOptions, SynthesisResult } from "./synthesize";
export type { Basin } from "./depressions";
export type { RiverConflict, RiverLine } from "./channels";
export { measureTerrain } from "./quality";
export type { TerrainQuality } from "./quality";
