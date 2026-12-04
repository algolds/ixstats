/**
 * The pipeline's `relief` step: the realm's hillshade (realm-relief.ts), elevation model (realm-dem.ts) and Terrain
 * base map (realm-terrain-base.ts, from the elevation model's heights and the climate layer) built from its stored
 * altitude bands, so it runs after `physical` has written them. It reads no art and needs no stored pipeline. A dry
 * run reports whether each layer's tiles or entry would change; a realm with no altitude bands is skipped.
 */
import {
  capDetails,
  changedStatus,
  skipped,
  type StepContext,
  type StepReport,
} from "./realm-map-pipeline.context";
import { applyRealmRelief, planRealmRelief, type ReliefSource } from "./realm-relief";
import { applyRealmDem, planRealmDem } from "./realm-dem";
import { loadAltitudeBands } from "./realm-relief.bands";
import { applyRealmTerrainBase, planRealmTerrainBase } from "./realm-terrain-base";

type Planned = { built: boolean; changed: boolean };
const change = (p: Planned) =>
  !p.changed ? "unchanged" : p.built ? "entry changes" : "tiles to build";

export async function runReliefStep(ctx: StepContext): Promise<StepReport> {
  ctx.progress(0, "Reading the altitude bands");
  let source: ReliefSource = { bands: true };
  if (typeof ctx.db.mapLayer?.findMany === "function") {
    const features = await loadAltitudeBands(ctx.db, ctx.realm.id);
    if (features.length === 0) return skipped("No altitude bands to shade");
    source = { features };
  }
  const plan = await planRealmRelief(ctx.db, ctx.realm.id, source);
  if (!plan) return skipped("No altitude bands to shade");
  ctx.progress(0.2, "Shaping the elevation model");
  const dem = await planRealmDem(ctx.db, ctx.realm.id, source);
  const terrain = dem && (await planRealmTerrainBase(ctx.db, ctx.realm.id, dem.grid));

  const layer = `relief: version ${plan.entry.version}, z0–${plan.entry.maxZoom}`;
  const demLayer = dem
    ? `elevation: version ${dem.entry.version}, z0–${dem.entry.maxZoom}`
    : "no elevation";
  const terrainLayer = terrain ? `terrain: version ${terrain.entry.version}` : "no terrain";
  const planned: [string, Planned | null][] = [
    [layer, plan],
    [demLayer, dem],
    [terrainLayer, terrain],
  ];
  if (planned.every(([, p]) => !p?.changed)) {
    return {
      status: "unchanged",
      summary: `${layer}, ${demLayer}, ${terrainLayer}, unchanged`,
      details: [],
    };
  }
  if (ctx.dryRun) {
    const summary = planned.map(([name, p]) => (p ? `${name}, ${change(p)}` : name)).join("; ");
    return { status: changedStatus(ctx), summary, details: [] };
  }

  ctx.progress(0.3, "Building tiles");
  const started = Date.now();
  const built = await applyRealmRelief(ctx.db, ctx.realm.id, plan);
  ctx.progress(0.5, "Building the elevation tiles");
  const builtDem = dem && (await applyRealmDem(ctx.db, ctx.realm.id, dem));
  ctx.progress(0.8, "Building the Terrain base map");
  const builtTerrain = terrain && (await applyRealmTerrainBase(ctx.db, ctx.realm.id, terrain));
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  const lines = [
    `${layer}: ${built.tiles} tiles written, ${built.skipped} fully transparent left out, in ${seconds} s`,
    ...(builtDem ? [`${demLayer}: ${builtDem.tiles} tiles written`] : []),
    ...(dem?.synthesis
      ? [
          `runtime erosion (${dem.synthesis.width}px, ${(dem.synthesis.elapsedMs / 1000).toFixed(1)} s): ${(dem.synthesis.bandMatch * 100).toFixed(1)}% band match, ${dem.synthesis.pitsOutsideOutlets} pits${dem.synthesis.riverInValley !== null ? `, river-in-valley ${dem.synthesis.riverInValley.toFixed(2)}` : ""}`,
        ]
      : []),
    ...(builtTerrain ? [`${terrainLayer}: ${builtTerrain.tiles} tiles written`] : []),
  ];
  const tiles = built.tiles + (builtDem?.tiles ?? 0) + (builtTerrain?.tiles ?? 0);
  return {
    status: "changed",
    summary: lines[0]!,
    details: capDetails(lines),
    counts: { tiles, skipped: built.skipped },
  };
}
