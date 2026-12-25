/**
 * The guards round what rerate-transport-routes.ts writes: the backup file, which database it belongs to, and the
 * write that leaves a route edited meanwhile.
 */
import { closeSync, fsyncSync, openSync, writeFileSync } from "node:fs";
import type { PrismaClient } from "@prisma/client";
import {
  updateData,
  type RatedRoute,
  type RouteValues,
  type StoredRoute,
} from "./rerate-transport-routes-plan";

/** Which database a run talks to: `host:port/name`, and what tells two servers behind the same name apart. */
export interface DatabaseIdentity {
  database: string;
  server: string;
}

export interface Backup extends DatabaseIdentity {
  routes: RatedRoute[];
}

/** The server's system identifier, or its own address and data folder where the role may not read that. */
export async function serverIdentity(db: Pick<PrismaClient, "$queryRaw">): Promise<string> {
  try {
    const [row] = await db.$queryRaw<
      { id: string }[]
    >`SELECT system_identifier::text AS id FROM pg_control_system()`;
    return `system ${row!.id}`;
  } catch {
    const [row] = await db.$queryRaw<
      { address: string | null; folder: string }[]
    >`SELECT inet_server_addr()::text AS address, current_setting('data_directory') AS folder`;
    return `server ${row!.address} ${row!.folder}`;
  }
}

/** A new file, on disk when this returns: `--restore` needs it even if the machine stops during the writes. */
export function saveBackup(file: string, backup: Backup): void {
  const fd = openSync(file, "wx");
  try {
    writeFileSync(fd, JSON.stringify(backup, null, 2));
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

/** Why a backup must not be restored into this database, or null when it may. */
export function backupRefusal(backup: Backup, here: DatabaseIdentity): string | null {
  if (backup.database === here.database && backup.server === here.server) return null;
  return `This backup is of ${backup.database} (${backup.server}), not of ${here.database} (${here.server}).`;
}

/** Writes each route only if it is still the row that was read, all in one transaction; returns those left. */
export function writeRoutes(
  db: Pick<PrismaClient, "$transaction">,
  writes: readonly { route: StoredRoute; values: RouteValues }[]
): Promise<StoredRoute[]> {
  return db.$transaction(
    async (tx) => {
      const left: StoredRoute[] = [];
      for (const { route, values } of writes) {
        const { count } = await tx.transportRoute.updateMany({
          where: { id: route.id, updatedAt: route.updatedAt },
          data: updateData(route, values),
        });
        if (count === 0) left.push(route);
      }
      return left;
    },
    { maxWait: 10_000, timeout: 120_000 }
  );
}
