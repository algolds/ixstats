/**
 * Store a synthesized height grid for a realm and rebuild its DEM (the owner runs this where the realm lives).
 *   bun scripts/realms/apply-terrain.ts --realm <id|slug> --file <path> [--dry-run]
 * The file comes from synthesize-terrain.ts (`<realmId>-<fingerprint>.f32.gz`). Checks before anything is written:
 * the file decodes (a bad one is refused with the decoder's message), it is 8192 wide like the DEM grid (any other
 * width is refused: the DEM would ignore it), it is this realm's, and the fingerprint of the
 * realm's altitude bands on this database is the one in its name (otherwise: the bands changed since the grid was
 * made, rerun the synthesis on a fresh copy). Then saves the grid (realm-terrain-store.ts) and runs
 * `buildRealmDem(db, realmId, { bands: true })`, which reads it, and prints the DEM's new version. --dry-run stops
 * after the checks.
 */
import { readFile } from "node:fs/promises";
import { loadAltitudeBands } from "~/server/modules/maps/realm-relief.bands";
import { buildRealmDem } from "~/server/modules/maps/realm-dem";
import {
  bandsFingerprint,
  saveSynthesizedTerrain,
} from "~/server/modules/maps/realm-terrain-store";
import { createPrismaClient } from "~/server/prisma-client";
import { checkTerrainUpload, parseTerrainArgs } from "./terrain-script-args";

async function run(db: ReturnType<typeof createPrismaClient>): Promise<void> {
  const args = parseTerrainArgs(process.argv.slice(2), ["file", "dry-run"]);
  if (!args.file) throw new Error("missing --file");
  const realm = await db.realm.findFirst({
    where: { OR: [{ id: args.realm }, { slug: args.realm }] },
    select: { id: true, name: true },
  });
  if (!realm) throw new Error(`no realm with id or slug "${args.realm}"`);

  const bytes = await readFile(args.file);
  const checked = checkTerrainUpload({
    realmId: realm.id,
    fileName: args.file,
    bytes,
    currentFingerprint: bandsFingerprint(await loadAltitudeBands(db, realm.id)),
  });
  if (!checked.ok) throw new Error(`refused, nothing written: ${checked.reason}`);
  const { grid, fingerprint } = checked;
  console.log(
    `${realm.name} (${realm.id}): ${grid.width}×${grid.height} grid for bands ${fingerprint}: checks passed`
  );
  if (args.dryRun) {
    console.log("dry run: nothing written");
    return;
  }

  console.log(`stored ${await saveSynthesizedTerrain(realm.id, fingerprint, grid)}`);
  const dem = await buildRealmDem(db, realm.id, { bands: true });
  if (!dem) throw new Error("the realm has no altitude bands: no DEM was built");
  console.log(`DEM ${dem.version}: ${dem.built ? `built, ${dem.tiles} tiles` : "already built"}`);
}

const db = createPrismaClient();
run(db)
  .catch((error: Error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.$disconnect();
    // The cache module's Redis client keeps the event loop alive
    process.exit();
  });
