/** The climate check: where a drawn climate zone looks unlikely beside the model. Read only. */
import * as z from "zod";
import { createTRPCRouter, protectedProcedure } from "~/server/api/trpc";
import { realmScopeInput, requireMapPowerRealmId } from "~/server/api/trpc/realm-scope";
import { climateMisfits } from "~/server/modules/maps/realm-climate";

export const geoEditorClimateRouter = createTRPCRouter({
  /**
   * The places of a realm to look at; needs `map_coastline`. `mapVersion` is only part of the client's cache key, so
   * that a change to the map asks again.
   */
  climateCheck: protectedProcedure
    .input(z.object({ ...realmScopeInput.shape, mapVersion: z.number().optional() }))
    .query(async ({ ctx, input }) => {
      const realmId = await requireMapPowerRealmId(ctx, input.realm, "map_coastline");
      return climateMisfits(ctx.db, realmId);
    }),
});
