import type { PrismaClient } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import { hasCountryWriteAccess } from "./country-authorization";

type VisibilitySwitch = "hideDiplomaticOps" | "hideStratcommIntel";

type VisibilityContext = Omit<Parameters<typeof hasCountryWriteAccess>[0], "db"> & {
  db: PrismaClient;
};

/**
 * Whether an admin has hidden this part of a nation's record (its diplomacy, or its defense) from this viewer.
 * The nation's owner and privileged roles always see it.
 */
export async function isHiddenFromViewer(
  ctx: VisibilityContext,
  countryId: string,
  part: VisibilitySwitch
): Promise<boolean> {
  const hidden = await ctx.db.country.findFirst({
    where: { id: countryId, [part]: true },
    select: { id: true },
  });
  return hidden !== null && !(await hasCountryWriteAccess(ctx, countryId));
}

/** Refuses a single-record defense read an admin has hidden (lists answer empty instead). */
export async function assertDefenseVisible(
  ctx: VisibilityContext,
  countryId: string
): Promise<void> {
  if (await isHiddenFromViewer(ctx, countryId, "hideStratcommIntel")) {
    throw new TRPCError({ code: "FORBIDDEN", message: "This nation's defense record is private." });
  }
}
