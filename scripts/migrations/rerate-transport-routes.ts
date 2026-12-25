/**
 * One-off: rate every stored land route by the ground it crosses, as a drawn route is rated, and price it again.
 * Sea and air routes are left alone, as are the routes of map drafts and a route whose terrain can't be read.
 *
 *   bun run db:rerate-transport-routes                        # dry run: print the plan
 *   bun run db:rerate-transport-routes -- --apply             # save a backup, then write
 *   bun run db:rerate-transport-routes -- --restore <file>    # put a backup of --apply back
 *
 * Writes `terrainDifficulty`, and cost and maintenance where the route holds them (`properties`, `costBillion`);
 * nothing else but `updatedAt`. A route edited since it was read is left as it is. Refuses the production database
 * without `--production`, and a backup of another database.
 *
 * Set MAP_RASTER_DIR to the folder the web process uses. A realm whose settings record an elevation model is rated
 * from that model only: the run stops when its folder isn't there, and skips a route whose tile is missing.
 */
import "../lib/load-env";
import { readFileSync } from "node:fs";
import path from "node:path";
import { MAP_DRAFT_REALM_STATUS } from "~/lib/realms/realm-ids";
import { createPrismaClient } from "~/server/prisma-client";
import {
  linePoints,
  recordedHeightSource,
  routeDifficultyReader,
} from "~/server/modules/maps/route-difficulty";
import { databaseLabel, productionDatabaseRefusal } from "../lib/database-guard";
import {
  backupRefusal,
  saveBackup,
  serverIdentity,
  writeRoutes,
  type Backup,
  type DatabaseIdentity,
} from "./rerate-transport-routes-io";
import {
  isRated,
  leaveOutDrafts,
  planRerate,
  planRestore,
  summarise,
  type RatedRoute,
  type RouteValues,
  type StoredRoute,
} from "./rerate-transport-routes-plan";

const db = createPrismaClient();
const restoreAt = process.argv.indexOf("--restore");

const readRoutes = (): Promise<StoredRoute[]> =>
  db.transportRoute.findMany({ orderBy: { id: "asc" } });

/** Route edits clear no cache either: a cached route read expires by itself. */
const nothingToRestart = () =>
  console.log("Nothing to restart: cached route reads expire within a minute.");

const named = (route: { id: string; name: string | null }) =>
  `${route.name ?? route.id} (${route.id})`;

/** One terrain reader per realm, every realm's source checked before any route is rated. */
async function rater(routes: readonly StoredRoute[]) {
  const readers = new Map<string, ReturnType<typeof routeDifficultyReader>>();
  for (const realmId of new Set(routes.filter(isRated).map((r) => r.realmId))) {
    const { label, model } = await recordedHeightSource(db, realmId);
    console.log(`Realm ${realmId}: heights from ${label}`);
    readers.set(realmId, routeDifficultyReader(db, realmId, model));
  }
  return (route: StoredRoute) => readers.get(route.realmId)!(linePoints(route.geometry));
}

async function printPlan(rated: readonly RatedRoute[], changes: readonly RatedRoute[]) {
  const countries = await db.country.findMany({ select: { id: true, name: true } });
  const nation = new Map(countries.map((c) => [c.id, c.name]));
  const nationOf = (r: RatedRoute) => nation.get(r.countryId ?? "") ?? "(no nation)";
  const group = (key: (r: RatedRoute) => string) =>
    [...new Set(rated.map(key))]
      .sort()
      .map((label) => [label, rated.filter((r) => key(r) === label)] as const);
  const line = (label: string, of: readonly RatedRoute[]) => {
    const { routes, difficulty, costBillion, maintenance } = summarise(of);
    console.log(
      `  ${label}: ${routes} routes, mean difficulty ${difficulty.join(" -> ")}, ` +
        `cost ${costBillion.join(" -> ")} bn, maintenance ${maintenance.join(" -> ")} bn/yr`
    );
  };
  console.log(`${changes.length} of ${rated.length} land routes to change.`);
  for (const [label, of] of group((r) => `${nationOf(r)}, ${r.routeType}`)) line(label, of);
  for (const [label, of] of group(nationOf)) line(`All of ${label}`, of);
  line("All", rated);

  const cost = (v: RouteValues) => v.costBillion ?? v.column ?? 0;
  const delta = (r: RatedRoute) => Math.abs(cost(r.after) - cost(r.before));
  if (changes.length) console.log("The ten that change most:");
  for (const r of [...changes].sort((a, b) => delta(b) - delta(a)).slice(0, 10)) {
    console.log(
      `  ${r.name ?? r.id} (${nationOf(r)}): difficulty ${r.before.terrainDifficulty} -> ` +
        `${r.after.terrainDifficulty}, cost ${cost(r.before)} -> ${cost(r.after)} bn`
    );
  }
}

async function rerate(apply: boolean, here: DatabaseIdentity) {
  const drafts = await db.realm.findMany({
    where: { status: MAP_DRAFT_REALM_STATUS },
    select: { id: true },
  });
  const { routes, inDrafts } = leaveOutDrafts(
    await readRoutes(),
    drafts.map((draft) => draft.id)
  );
  const { rated, changes, unread, badCost } = await planRerate(routes, await rater(routes));
  await printPlan(rated, changes);
  console.log(`Left out, in map drafts: ${inDrafts} routes`);
  for (const r of unread) console.log(`Skipped, no terrain: ${named(r)}`);
  for (const r of badCost) console.log(`Skipped, stored cost is not a number: ${named(r)}`);

  if (!apply) return console.log("DRY RUN: nothing written. Pass --apply to write.");
  if (!changes.length) return console.log("Nothing to write.");

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const file = path.resolve(`rerate-transport-routes-${stamp}.json.backup`);
  saveBackup(file, { ...here, routes: changes });
  console.log(`Backup: ${file}`);

  const byId = new Map(routes.map((route) => [route.id, route]));
  const left = await writeRoutes(
    db,
    changes.map((c) => ({ route: byId.get(c.id)!, values: c.after }))
  );
  console.log(`Wrote ${changes.length - left.length} of ${changes.length} routes.`);
  for (const r of left) console.log(`Left, edited or deleted meanwhile: ${named(r)}`);
  nothingToRestart();
}

async function restore(file: string, here: DatabaseIdentity) {
  const backup = JSON.parse(readFileSync(file, "utf8")) as Backup;
  const refusal = backupRefusal(backup, here);
  if (refusal) throw new Error(refusal);

  const { writes, deleted, already, edited } = planRestore(backup.routes, await readRoutes());
  const left = [...edited, ...(await writeRoutes(db, writes))];
  console.log(
    `Restored ${backup.routes.length - deleted.length - already.length - left.length} of ` +
      `${backup.routes.length} routes: ${deleted.length} deleted, ${already.length} already restored, ` +
      `${left.length} edited since.`
  );
  for (const r of deleted) console.log(`Left, deleted: ${named(r)}`);
  for (const r of left) console.log(`Left, edited since: ${named(r)}`);
  nothingToRestart();
}

async function main() {
  const url = process.env.DATABASE_URL;
  const refusal = productionDatabaseRefusal(url, process.argv.includes("--production"));
  console.log(`Database: ${databaseLabel(url)}`);
  if (refusal) throw new Error(refusal);
  const here = { database: databaseLabel(url), server: await serverIdentity(db) };
  console.log(`Server: ${here.server}`);

  if (restoreAt === -1) await rerate(process.argv.includes("--apply"), here);
  else await restore(process.argv[restoreAt + 1] ?? "", here);
}

main()
  .catch((error: Error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.$disconnect();
    // The Redis connection opened on import keeps the event loop alive: exit explicitly
    process.exit(process.exitCode ?? 0);
  });
