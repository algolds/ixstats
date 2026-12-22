/**
 * The hand-written audit rows of the admin routers. adminProcedure already logs every admin mutation by its path;
 * these add what changed. `adminAuditTrail` writes to AuditLog, `logAdminAction` to AdminAuditLog.
 * Pinned row by row in src/tests/server/api/routers/admin-audit-trail.test.ts.
 */
import { TRPCError } from "@trpc/server";
import type { PrismaClient } from "@prisma/client";

/** Admin context the audited mutations run in. */
type AdminCtx = { db: PrismaClient; auth?: { userId: string | null } | null };

/** The success and failure rows of one router: its action prefix and the tags of its server log lines. */
export function adminAuditTrail(prefix: string, logTag: string, backgroundTag: string) {
  return {
    /** Records a successful admin action in the audit log and the server log. */
    async auditSuccess(ctx: AdminCtx, action: string, details: object, logLine: string) {
      await ctx.db.auditLog.create({
        data: {
          userId: ctx.auth!.userId,
          action: `${prefix}.${action}`,
          details: JSON.stringify(details),
          success: true,
          timestamp: new Date(),
        },
      });
      console.log(`[${logTag}] Admin ${ctx.auth!.userId} ${logLine}`);
    },

    /**
     * Runs an admin mutation; on failure it is logged, recorded in the audit log, and surfaced as
     * `failureMessage` (INTERNAL_SERVER_ERROR) unless `mapError` or `passThroughTrpc` says otherwise.
     */
    async auditedMutation<T>(
      ctx: AdminCtx,
      opts: {
        action: string;
        label: string;
        input: object;
        failureMessage: string;
        passThroughTrpc?: boolean;
        mapError?: (error: unknown) => TRPCError | null;
      },
      run: () => Promise<T>
    ): Promise<T> {
      try {
        return await run();
      } catch (error) {
        console.error(`[${logTag}] Admin failed to ${opts.label}:`, error);
        await ctx.db.auditLog
          .create({
            data: {
              userId: ctx.auth!.userId,
              action: `${prefix}.${opts.action}`,
              details: JSON.stringify({ input: opts.input }),
              success: false,
              error: error instanceof Error ? error.message : "Unknown error",
              timestamp: new Date(),
            },
          })
          .catch((err: Error) => {
            console.error(`[${backgroundTag}] Background op failed:`, err.message);
          });

        if (opts.passThroughTrpc && error instanceof TRPCError) throw error;
        throw (
          opts.mapError?.(error) ??
          new TRPCError({
            code: "INTERNAL_SERVER_ERROR",
            message: opts.failureMessage,
            cause: error,
          })
        );
      }
    },
  };
}

interface AdminAction {
  action: string;
  targetType: string;
  targetId: string;
  targetName: string;
  adminId: string;
  adminName: string;
  /** Left to the column's default (now) when omitted. */
  timestamp?: Date;
  ipAddress?: string;
  /** Stored as JSON; empty text when omitted. */
  changes?: object;
}

/** Writes one AdminAuditLog row. A failed write is the caller's to handle. */
export async function logAdminAction(
  db: Pick<PrismaClient, "adminAuditLog">,
  { changes, ...row }: AdminAction
) {
  await db.adminAuditLog.create({
    data: { ...row, changes: changes ? JSON.stringify(changes) : "" },
  });
}

/** The acting admin by database id and Clerk id, with the time of the action. */
export const adminStamp = (ctx: { user: { id: string; clerkUserId: string } }) => ({
  adminId: ctx.user.id,
  adminName: ctx.user.clerkUserId,
  timestamp: new Date(),
});
