/**
 * What synthesize-terrain.ts and apply-terrain.ts share, with no database and no files so it can be tested: the
 * arguments, the name of a grid file, and the checks apply-terrain.ts makes on a file before it writes anything.
 */
import path from "node:path";
import { DEM_GRID_WIDTH } from "~/lib/maps/dem";
import type { HeightGrid } from "~/lib/worldgen/relief";
import { parseTerrainFile } from "~/server/modules/maps/realm-terrain-store";

export interface TerrainArgs {
  realm: string;
  out?: string;
  seed?: number;
  coarse?: number;
  fine?: number;
  file?: string;
  dryRun: boolean;
}

type ValueFlag = "out" | "seed" | "coarse" | "fine" | "file";
/** The flags a script may take besides `--realm`. */
export type TerrainFlag = ValueFlag | "dry-run";

const VALUE_FLAGS: readonly string[] = ["out", "seed", "coarse", "fine", "file"];

function whole(flag: string, text: string): number {
  if (!/^\d+$/.test(text)) throw new Error(`--${flag} must be a whole number, not "${text}"`);
  return Number(text);
}

function width(flag: string, text: string): number {
  const n = whole(flag, text);
  if (n === 0 || n % 2 !== 0)
    throw new Error(`--${flag} must be a positive even number, not "${text}"`);
  return n;
}

function setValue(args: TerrainArgs, flag: ValueFlag, text: string): void {
  if (flag === "out" || flag === "file") args[flag] = text;
  else if (flag === "seed") args.seed = whole(flag, text);
  else args[flag] = width(flag, text);
}

/**
 * The arguments of a terrain script: `--realm <id>` is always needed, `allowed` lists the other flags the script
 * takes (`out`, `seed`, `coarse`, `fine`, `file` with a value; `dry-run` without). Anything else is refused.
 */
export function parseTerrainArgs(
  argv: readonly string[],
  allowed: readonly TerrainFlag[]
): TerrainArgs {
  const args: Partial<TerrainArgs> = { dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (!arg.startsWith("--")) throw new Error(`unexpected argument ${arg}`);
    const flag = arg.slice(2);
    if (flag === "dry-run" && allowed.includes("dry-run")) {
      args.dryRun = true;
    } else if (
      flag === "realm" ||
      (VALUE_FLAGS.includes(flag) && allowed.includes(flag as TerrainFlag))
    ) {
      const value = argv[++i];
      if (value === undefined || value.startsWith("--")) throw new Error(`--${flag} needs a value`);
      if (flag === "realm") args.realm = value;
      else setValue(args as TerrainArgs, flag as ValueFlag, value);
    } else {
      throw new Error(`unknown flag --${flag}`);
    }
  }
  if (!args.realm) throw new Error("missing --realm");
  return args as TerrainArgs;
}

const SUFFIX = ".f32.gz";
const FILE_NAME = /^(.+)-([a-f0-9]{16})\.f32\.gz$/;

/** The name of a realm's grid file for the bands with this fingerprint. */
export const terrainFileName = (realmId: string, fingerprint: string): string =>
  `${realmId}-${fingerprint}${SUFFIX}`;

export type UploadCheck =
  { ok: true; fingerprint: string; grid: HeightGrid } | { ok: false; reason: string };

/**
 * Whether a grid file can be stored for the realm: the bytes must decode (a bad file is refused with the decoder's
 * message, whatever its name says) to a 2:1 grid as wide as the DEM's (`demWidth`, `DEM_GRID_WIDTH` unless a test
 * says otherwise: the DEM ignores any other size, so storing one would delete the good grid and change nothing), its
 * name says the realm and the bands it was made from, and the
 * realm's bands must still be those (`currentFingerprint`, recomputed on the target database). Returns the reason
 * when not; nothing is written either way.
 */
export function checkTerrainUpload(input: {
  realmId: string;
  fileName: string;
  bytes: Uint8Array;
  currentFingerprint: string;
  demWidth?: number;
}): UploadCheck {
  let grid: HeightGrid;
  try {
    grid = parseTerrainFile(input.bytes);
  } catch (error) {
    return { ok: false, reason: (error as Error).message };
  }
  if (grid.width !== grid.height * 2) {
    return { ok: false, reason: `the grid is ${grid.width}×${grid.height}, not 2:1` };
  }
  const demWidth = input.demWidth ?? DEM_GRID_WIDTH;
  if (grid.width !== demWidth) {
    return {
      ok: false,
      reason:
        `the grid is ${grid.width}×${grid.height}, the DEM grid is ${demWidth}×${demWidth / 2}:` +
        ` synthesize it with --fine ${demWidth}`,
    };
  }
  const base = path.basename(input.fileName);
  const match = FILE_NAME.exec(base);
  if (!match) {
    return { ok: false, reason: `"${base}" is not named <realm id>-<bands fingerprint>${SUFFIX}` };
  }
  const fileRealm = match[1]!;
  const fingerprint = match[2]!;
  if (fileRealm !== input.realmId) {
    return { ok: false, reason: `the file is for realm ${fileRealm}, not realm ${input.realmId}` };
  }
  if (fingerprint !== input.currentFingerprint) {
    return {
      ok: false,
      reason:
        "the bands changed since this grid was made; rerun the synthesis on a fresh copy" +
        ` (file ${fingerprint}, realm now ${input.currentFingerprint})`,
    };
  }
  return { ok: true, fingerprint, grid };
}
