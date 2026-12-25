/**
 * How hard the ground under a transport route is, 0-1: 20 points evenly along the line (`groundHeightsReader`, so the
 * sea counts as 0 m, also on a realm that has bands but no elevation model), then what the harder direction climbs.
 * The one rating of a drawn route, a generated network and the re-rating of stored routes.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { normalizeTerrainDifficulty, samplePolylinePoints } from "~/lib/maps/geo-math";
import { groundHeightsReader, hasAltitudeBands } from "./ground-height";

const SAMPLE_COUNT = 20;

/** A route geometry's [lng, lat] vertices; none when it has no coordinate list. */
export function linePoints(geometry: Prisma.JsonValue): [number, number][] {
  const coords = (geometry as { coordinates?: number[][] } | null)?.coordinates ?? [];
  return coords
    .filter((c) => c.length >= 2 && c[0] !== undefined && c[1] !== undefined)
    .map((c) => [c[0]!, c[1]!]);
}

/**
 * Rates lines of one realm with one terrain reader. Null when there is no line to walk, the terrain can't be read or
 * the realm draws none: the caller says what stands in.
 */
export function routeDifficultyReader(db: PrismaClient, realmId: string) {
  const heightsAlong = groundHeightsReader(db, realmId);
  let bands: Promise<boolean> | undefined;
  return async (line: readonly [number, number][]): Promise<number | null> => {
    const samples = samplePolylinePoints([...line], SAMPLE_COUNT);
    if (samples.length < 2) return null;
    try {
      const heights = await heightsAlong(samples);
      const unread = heights.every((height) => height === null);
      if (unread && !(await (bands ??= hasAltitudeBands(db, realmId)))) return null;
      return normalizeTerrainDifficulty(heights.map((height) => height ?? 0));
    } catch {
      return null;
    }
  };
}
