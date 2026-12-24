import * as z from "zod";
import { adminProcedure } from "~/server/api/trpc";
import { queueGeoProfileRecalculation } from "./profile-job";
export const adminOpsProcedures = {
  /**
   * Admin: queue a recompute of the stored geo profiles (one country, or every country with geometry), and with
   * them the country's map-derived `GeographicResource` rows. The `geo-profiles` cron job does the work.
   */
  recalculateGeoProfiles: adminProcedure
    .input(z.object({ countryId: z.string().optional() }).optional())
    .mutation(({ ctx, input }) => queueGeoProfileRecalculation(ctx.db, input?.countryId)),
};
