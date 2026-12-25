/**
 * One-off: rate every stored land route by the ground it crosses, as a drawn route is rated, and price it again.
 * Sea, canal and air routes are left alone, as is a route whose terrain can't be read.
 *
 *   bun run db:rerate-transport-routes                        # dry run: print the plan
 *   bun run db:rerate-transport-routes -- --apply             # save a backup, then write
 *   bun run db:rerate-transport-routes -- --restore <file>    # put a backup of --apply back
 *
 * Writes `terrainDifficulty`, and cost and maintenance where the route holds them (`properties`, `costBillion`);
 * nothing else but `updatedAt`. A route edited since it was read is left as it is. Refuses the production database
 * without `--production`.
 */
import "../lib/load-env";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createPrismaClient } from "~/server/prisma-client";
import { linePoints, routeDifficultyReader } from "~/server/modules/maps/route-difficulty";
import { databaseLabel, productionDatabaseRefusal } from "../lib/database-guard";
import {
  planRerate,
  planRestore,
  summarise,
  updateData,
  type RatedRoute,
  type RouteValues,
  type StoredRoute,
} from "./rerate-transport-routes-plan";

const db = createPrismaClient();
const restoreAt = process.argv.indexOf("--restore");

const readRoutes = (): Promise<StoredRoute[]> =>
  db.transportRoute.findMany({ orderBy: { id: "asc" } });

/** Writes each route only if it is still the row that was read; returns how many were. */
async function write(writes: readonly { route: StoredRoute; values: RouteValues }[]) {
  const results = await db.$transaction(
    writes.map(({ route, values }) =>
      db.transportRoute.updateMany({
        where: { id: route.id, updatedAt: route.updatedAt },
        data: updateData(route, values),
      })
    )
  );
  // Route edits clear no cache either: a cached route read expires by itself
  console.log("Nothing to restart: cached route reads expire within a minute.");
  return results.reduce((sum, { count }) => sum + count, 0);
}

/** One terrain reader per realm. */
function rater() {
  const readers = new Map<string, ReturnType<typeof routeDifficultyReader>>();
  return (route: StoredRoute) => {
    const read = readers.get(route.realmId) ?? routeDifficultyReader(db, route.realmId);
    readers.set(route.realmId, read);
    return read(linePoints(route.geometry));
  };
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

async function rerate(apply: boolean) {
  const routes = await readRoutes();
  const { rated, changes, unread } = await planRerate(routes, rater());
  await printPlan(rated, changes);
  for (const r of unread) console.log(`Skipped, no terrain: ${r.name ?? r.id} (${r.id})`);

  if (!apply) return console.log("DRY RUN: nothing written. Pass --apply to write.");
  if (!changes.length) return console.log("Nothing to write.");

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const file = path.resolve(`rerate-transport-routes-${stamp}.json.backup`);
  writeFileSync(file, JSON.stringify(changes, null, 2), { flag: "wx" });
  console.log(`Backup: ${file}`);

  const byId = new Map(routes.map((route) => [route.id, route]));
  const written = await write(changes.map((c) => ({ route: byId.get(c.id)!, values: c.after })));
  console.log(`Wrote ${written} routes; ${changes.length - written} edited meanwhile, left alone.`);
}

async function restore(file: string) {
  const backup = JSON.parse(readFileSync(file, "utf8")) as RatedRoute[];
  const { writes, edited } = planRestore(backup, await readRoutes());
  const written = await write(writes);
  console.log(`Restored ${written} of ${backup.length} routes.`);
  for (const r of edited) console.log(`Left, edited since: ${r.name ?? r.id} (${r.id})`);
}

async function main() {
  const url = process.env.DATABASE_URL;
  console.log(`Database: ${databaseLabel(url)}`);
  const refusal = productionDatabaseRefusal(url, process.argv.includes("--production"));
  if (refusal) throw new Error(refusal);

  if (restoreAt === -1) await rerate(process.argv.includes("--apply"));
  else await restore(process.argv[restoreAt + 1] ?? "");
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
