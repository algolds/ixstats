/**
 * Synthesize the height grid of a hand-drawn realm from its altitude bands, rivers and lakes (dev machine only).
 *   bun scripts/realms/synthesize-terrain.ts --realm <id|slug> [--out <dir>] [--seed N] [--coarse N] [--fine N]
 * Reads the realm's `altitudes`, `rivers` and `lakes` map layers from the local database, runs the constrained
 * synthesis (src/lib/worldgen/terrain/) and writes `<out>/<realmId>-<fingerprint>.f32.gz` (the grid, the format of
 * realm-terrain-store.ts) and `<out>/<realmId>-<fingerprint>.report.json` (quality, timings, conflicts, basins). The
 * fingerprint is the one apply-terrain.ts recomputes on the target database. Writes nothing to the database. Refuses
 * when NODE_ENV is production: synthesis takes minutes and about 2 GB, so it never runs on the production box.
 * --fine other than 8192 is for experiments: apply-terrain.ts refuses it. --out defaults to data/terrain-synthesis/ (git-ignored). Run it under `flock /tmp/claude-1000/ixstats-heavy.lock`.
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { PrismaClient } from "@prisma/client";
import type { Feature, Geometry } from "geojson";
import { synthesizeTerrain, type RiverLine, type SynthesisInput } from "~/lib/worldgen/terrain";
import { loadAltitudeBands, rasterizeBands } from "~/server/modules/maps/realm-relief.bands";
import { bandsFingerprint, encodeTerrainFile } from "~/server/modules/maps/realm-terrain-store";
import { createPrismaClient } from "~/server/prisma-client";
import { parseTerrainArgs, terrainFileName } from "./terrain-script-args";

const DEFAULT_OUT = "data/terrain-synthesis";
const DEFAULT_SEED = 1;
const DEFAULT_COARSE = 2048;
const DEFAULT_FINE = 8192;

type LayerDb = Pick<PrismaClient, "mapLayer">;

/** A layer's active features with their row ids as `id`. */
async function loadLayer(
  db: LayerDb,
  realmId: string,
  layerType: "rivers" | "lakes"
): Promise<Array<Feature<Geometry | null> & { id: string }>> {
  const rows = await db.mapLayer.findMany({
    where: { realmId, layerType, isActive: true },
    select: { id: true, geometry: true },
    orderBy: { featureId: "asc" },
    take: 50_000,
  });
  return rows.map((row) => ({
    type: "Feature",
    id: row.id,
    properties: {},
    geometry: row.geometry as Geometry | null,
  }));
}

/** One RiverLine per LineString, or per part of a MultiLineString, with the id of its row. */
function riverLines(
  features: ReadonlyArray<Feature<Geometry | null> & { id: string }>
): RiverLine[] {
  const lines: RiverLine[] = [];
  for (const { id, geometry } of features) {
    if (geometry?.type === "LineString") {
      lines.push({ id, coordinates: geometry.coordinates.map(([lng, lat]) => [lng!, lat!]) });
    } else if (geometry?.type === "MultiLineString") {
      for (const part of geometry.coordinates) {
        lines.push({ id, coordinates: part.map(([lng, lat]) => [lng!, lat!]) });
      }
    }
  }
  return lines;
}

/** Lakes drawn as one band (zone 1) with the bands' own rasterizer, so a lake lands on the pixels a band would. */
async function lakeMask(
  lakes: ReadonlyArray<Feature<Geometry | null>>,
  width: number
): Promise<Uint8Array> {
  const asBand = lakes.map((f): Feature<Geometry | null> => ({
    ...f,
    properties: { zone: "zone_1" },
  }));
  const drawn = await rasterizeBands(asBand, width, width / 2);
  return drawn
    ? drawn.zoneGrid.map((zone) => (zone > 0 ? 1 : 0))
    : new Uint8Array((width * width) / 2);
}

/** The synthesis input, rasterized in advance (it is synchronous) at the widths the two stages will ask for. */
async function buildInput(
  db: LayerDb,
  realmId: string,
  widths: number[],
  seed: number
): Promise<{ input: SynthesisInput; fingerprint: string; rivers: number; lakes: number }> {
  const features = await loadAltitudeBands(db, realmId);
  const bands = new Map<number, NonNullable<Awaited<ReturnType<typeof rasterizeBands>>>>();
  for (const width of widths) {
    const drawn = await rasterizeBands(features, width, width / 2);
    if (!drawn) throw new Error(`realm ${realmId} has no altitude bands`);
    bands.set(width, drawn);
  }
  const lakeFeatures = await loadLayer(db, realmId, "lakes");
  const masks = new Map<number, Uint8Array>();
  for (const width of widths) masks.set(width, await lakeMask(lakeFeatures, width));
  const rivers = riverLines(await loadLayer(db, realmId, "rivers"));
  const at = <T>(map: Map<number, T>, width: number): T => {
    const value = map.get(width);
    if (!value) throw new Error(`no input was drawn at width ${width}`);
    return value;
  };
  return {
    input: { bandsAt: (w) => at(bands, w), lakes: (w) => at(masks, w), rivers, seed },
    fingerprint: bandsFingerprint(features),
    rivers: rivers.length,
    lakes: lakeFeatures.length,
  };
}

async function run(db: PrismaClient): Promise<void> {
  if (process.env.NODE_ENV === "production") {
    throw new Error("synthesize-terrain.ts never runs in production: run it on the dev machine");
  }
  const args = parseTerrainArgs(process.argv.slice(2), ["out", "seed", "coarse", "fine"]);
  const realm = await db.realm.findFirst({
    where: { OR: [{ id: args.realm }, { slug: args.realm }] },
    select: { id: true, name: true },
  });
  if (!realm) throw new Error(`no realm with id or slug "${args.realm}"`);
  const coarse = args.coarse ?? DEFAULT_COARSE;
  const fine = args.fine ?? DEFAULT_FINE;
  const seed = args.seed ?? DEFAULT_SEED;
  console.log(
    `${realm.name} (${realm.id}): drawing bands, rivers and lakes at ${coarse} and ${fine}`
  );
  const { input, fingerprint, rivers, lakes } = await buildInput(
    db,
    realm.id,
    [coarse, fine],
    seed
  );
  console.log(`bands ${fingerprint}, ${rivers} river lines, ${lakes} lakes, seed ${seed}`);

  console.log(`RSS ${(process.memoryUsage().rss / 1024 ** 2).toFixed(0)} MB before synthesis`);
  let last = "";
  const result = synthesizeTerrain(input, {
    coarseWidth: coarse,
    fineWidth: fine,
    onProgress: (stage, fraction) => {
      if (stage === last) return;
      last = stage;
      console.log(`${Math.round(fraction * 100)}% ${stage}`);
    },
  });

  const out = path.resolve(args.out ?? DEFAULT_OUT);
  await mkdir(out, { recursive: true });
  const file = path.join(out, terrainFileName(realm.id, fingerprint));
  const reportFile = file.replace(/\.f32\.gz$/, ".report.json");
  await writeFile(file, encodeTerrainFile(result.grid));
  const report = {
    realmId: realm.id,
    fingerprint,
    seed,
    coarse,
    fine,
    quality: result.quality,
    timings: result.timings,
    conflicts: result.conflicts,
    basins: result.basins,
  };
  await writeFile(reportFile, JSON.stringify(report, null, 2));

  const q = result.quality;
  console.log(
    `quality: bandMatch ${(q.bandMatch * 100).toFixed(2)}% of ${q.scoredLandPixels} scored land pixels, ` +
      `${q.pixelsAboveCeiling} above their ceiling (max overshoot ${q.maxCeilingOvershoot.toFixed(2)} m), ` +
      `${q.pitsOutsideOutlets} pits outside outlets, river-in-valley ${q.riverInValley === null ? "n/a" : q.riverInValley.toFixed(3)}`
  );
  console.log(
    `${result.conflicts.length} river conflicts, ${result.basins.length} endorheic basins`
  );
  console.log(`peak RSS ${(process.resourceUsage().maxRSS / 1024).toFixed(0)} MB`);
  console.log(`wrote ${file}\n      ${reportFile}`);
}

const db = createPrismaClient();
run(db)
  .catch((error: Error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.$disconnect();
    process.exit();
  });
