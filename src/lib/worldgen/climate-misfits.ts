/**
 * Where a drawn zone looks unlikely beside what the model expects there: the places fitting the stored months had to
 * bend them far (climate-fit.ts), joined into patches for an editor to look at. Nothing is changed. Read on a 1° grid,
 * every second climate pixel each way, so a patch's area is approximate. Pure.
 */
import { kmPerDegreeLat, kmPerDegreeLng } from "~/lib/maps/planet";
import { fitMonths, misfitReason, stretchOf, type MisfitReason } from "./climate-fit";
import { CLIMATE_GRID, CLIMATE_SEA, type ClimateGrid, type DrawnZones } from "./climate-grid";
import { toXYZ } from "./v2/helpers/noise";

export interface ClimateMisfit {
  /** The zone, the reason and the patch's first cell: the same for the same map. */
  id: string;
  reason: MisfitReason;
  /** The drawn zone's code */
  code: string;
  /** To two significant figures */
  areaKm2: number;
  lng: number;
  lat: number;
}

/** A stretch of more than 0.8, counted in the fit's steps of 1/20 so that rounding can't tip it. */
const LISTED_ABOVE_STEPS = 16;

/** Climate pixels per cell, each way: a cell is 1° and is read from its north-west pixel. */
const EVERY = 2;
const WIDTH = CLIMATE_GRID.width / EVERY;
const HEIGHT = CLIMATE_GRID.height / EVERY;
const DEGREES = 360 / WIDTH;

/** Where the pixel a cell is read from has its centre. */
function placeOf(cell: number): { lng: number; lat: number } {
  const half = 180 / CLIMATE_GRID.width;
  return {
    lng: -180 + (cell % WIDTH) * DEGREES + half,
    lat: 90 - Math.floor(cell / WIDTH) * DEGREES - half,
  };
}

interface Misfit {
  code: string;
  reason: MisfitReason;
}

function misfitAt(grid: ClimateGrid, zones: DrawnZones, cell: number): Misfit | null {
  const pixel = Math.floor(cell / WIDTH) * EVERY * CLIMATE_GRID.width + (cell % WIDTH) * EVERY;
  const rule = zones.rules[zones.grid[pixel]! - 1];
  const from = pixel * CLIMATE_GRID.values;
  if (!rule || grid[from + 24] === CLIMATE_SEA) return null;
  const temps = Array.from(grid.subarray(from, from + 12), (tenths) => tenths / 10);
  const rains = grid.subarray(from + 12, from + 24);
  const southern = placeOf(cell).lat < 0;
  const fitted = fitMonths(rule, temps, rains, southern);
  if (Math.round(stretchOf(fitted) * 20) <= LISTED_ABOVE_STEPS) return null;
  return { code: rule.code, reason: misfitReason(rule, temps, rains, southern, fitted) };
}

/** The cells sharing an edge or a corner with one: east and west wrap at 180°, and there is no row past a pole. */
function neighboursOf(cell: number): number[] {
  const x = cell % WIDTH;
  const rows = [cell - x - WIDTH, cell - x, cell - x + WIDTH];
  return rows
    .filter((row) => row >= 0 && row < WIDTH * HEIGHT)
    .flatMap((row) => [-1, 0, 1].map((dx) => row + ((x + dx + WIDTH) % WIDTH)));
}

/** The cells joined to `first` with the same zone and reason, taken out of `misfits`. */
function takePatch(misfits: Map<number, Misfit>, first: number, { code, reason }: Misfit) {
  const cells = [first];
  misfits.delete(first);
  for (let i = 0; i < cells.length; i++) {
    for (const next of neighboursOf(cells[i]!)) {
      const other = misfits.get(next);
      if (other?.code !== code || other.reason !== reason) continue;
      misfits.delete(next);
      cells.push(next);
    }
  }
  return cells;
}

/** A patch's area, and its own cell nearest its middle (taken on the sphere, so 180° is nothing special). */
function measure(cells: number[], radiusKm: number) {
  const points = cells.map((cell) => {
    const { lng, lat } = placeOf(cell);
    const km2 = kmPerDegreeLng(lat, radiusKm) * kmPerDegreeLat(radiusKm) * DEGREES * DEGREES;
    return { lng, lat, km2, at: toXYZ(lng, lat) };
  });
  const middle = [0, 0, 0];
  let areaKm2 = 0;
  for (const { km2, at } of points) {
    areaKm2 += km2;
    for (let axis = 0; axis < 3; axis++) middle[axis]! += at[axis]! * km2;
  }
  const toward = ({ at }: (typeof points)[number]) =>
    at[0]! * middle[0]! + at[1]! * middle[1]! + at[2]! * middle[2]!;
  const nearest = points.reduce((best, point) => (toward(point) > toward(best) ? point : best));
  return { areaKm2, lng: nearest.lng, lat: nearest.lat };
}

/** Every listed patch of the realm, the largest first, on a planet of `radiusKm`. */
export function findMisfits(
  grid: ClimateGrid,
  zones: DrawnZones,
  radiusKm: number
): ClimateMisfit[] {
  const misfits = new Map<number, Misfit>();
  for (let cell = 0; cell < WIDTH * HEIGHT; cell++) {
    const misfit = misfitAt(grid, zones, cell);
    if (misfit) misfits.set(cell, misfit);
  }
  const patches: ClimateMisfit[] = [];
  // A Map is walked in the order it was filled and skips what has been taken, so a patch starts at its first cell
  for (const [first, misfit] of misfits) {
    const { areaKm2, lng, lat } = measure(takePatch(misfits, first, misfit), radiusKm);
    const { code, reason } = misfit;
    patches.push({ id: `${code}:${reason}:${first}`, reason, code, areaKm2, lng, lat });
  }
  return patches
    .sort((a, b) => b.areaKm2 - a.areaKm2)
    .map((patch) => ({ ...patch, areaKm2: Number(patch.areaKm2.toPrecision(2)) }));
}
