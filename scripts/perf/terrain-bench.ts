/**
 * Terrain synthesis bench: `flock /tmp/claude-1000/ixstats-heavy.lock bun scripts/perf/terrain-bench.ts`.
 * Bands made from a generated Eurth-preset world (seed 7: its cell heights rasterized with `heightsFromCells` and
 * banded by ELEVATION_ZONES), no rivers and no lakes (clean input first, spec ruling 7), synthesized at 2048/8192.
 * Prints the timings, the quality, the conflict and basin counts and the peak RSS. No database, nothing written.
 */
import { ELEVATION_ZONES } from "~/lib/maps/elevation-config";
import { heightsFromCells, type BandLimits } from "~/lib/worldgen/relief";
import { synthesizeTerrain, type SynthesisInput } from "~/lib/worldgen/terrain";
import { WORLD_PRESETS } from "~/lib/worldgen/v2/config";
import { generateWorld } from "~/lib/worldgen/v2";

const SEED = 7;
const COARSE = 2048;
const FINE = 8192;
const ZONES = ELEVATION_ZONES.map((z) => ({ min: z.elevationMin, max: z.elevationMax }));

/** The band of a height: 0 for the sea, else the first zone whose ceiling reaches it (above them all: the top). */
function levelOf(metres: number): number {
  if (metres <= 0) return 0;
  const zone = ZONES.findIndex((z) => metres <= z.max);
  return (zone === -1 ? ZONES.length - 1 : zone) + 1;
}

function bandsOfWorld(cells: Float32Array, width: number): BandLimits {
  const heights = heightsFromCells(cells, width);
  const zoneGrid = new Uint8Array(heights.metres.length);
  for (let i = 0; i < zoneGrid.length; i++) zoneGrid[i] = levelOf(heights.metres[i]!);
  return { zoneGrid, zones: ZONES };
}

function main(): void {
  console.log(`generating Eurth, seed ${SEED}`);
  const { cells } = generateWorld({ ...WORLD_PRESETS.eurth, seed: SEED });
  const cache = new Map<number, BandLimits>();
  const bandsAt = (width: number): BandLimits => {
    const hit = cache.get(width) ?? bandsOfWorld(cells, width);
    cache.set(width, hit);
    return hit;
  };
  const input: SynthesisInput = {
    bandsAt,
    rivers: [],
    lakes: (width) => new Uint8Array((width * width) / 2),
    seed: SEED,
  };
  bandsAt(COARSE);
  bandsAt(FINE);

  const before = process.memoryUsage().rss / 1024 ** 2;
  const start = performance.now();
  let last = "";
  const result = synthesizeTerrain(input, {
    coarseWidth: COARSE,
    fineWidth: FINE,
    onProgress: (stage, fraction) => {
      if (stage === last) return;
      last = stage;
      console.log(`${Math.round(fraction * 100)}% ${stage}`);
    },
  });
  const seconds = (performance.now() - start) / 1000;

  for (const [stage, ms] of Object.entries(result.timings))
    console.log(`  ${stage}: ${(ms / 1000).toFixed(2)} s`);
  const q = result.quality;
  console.log(`wall time ${seconds.toFixed(1)} s (synthesis only, bands drawn beforehand)`);
  console.log(
    `quality: bandMatch ${(q.bandMatch * 100).toFixed(3)}% of ${q.scoredLandPixels} scored land pixels, ` +
      `${q.pixelsAboveCeiling} land pixels above their ceiling (max overshoot ${q.maxCeilingOvershoot.toFixed(2)} m), ` +
      `${q.pitsOutsideOutlets} pits outside outlets, river-in-valley ${q.riverInValley === null ? "n/a (no rivers)" : q.riverInValley.toFixed(3)}`
  );
  console.log(
    `${result.conflicts.length} river conflicts, ${result.basins.length} endorheic basins`
  );
  console.log(
    `RSS ${before.toFixed(0)} MB before synthesis (world and bands), peak ${(process.resourceUsage().maxRSS / 1024).toFixed(0)} MB`
  );
  const pass = q.bandMatch >= 0.995 && q.pitsOutsideOutlets === 0 && seconds < 600;
  console.log(pass ? "PASS" : "FAIL");
  process.exitCode = pass ? 0 : 1;
}

main();
