/**
 * Border History tRPC procedures.
 *
 * Read-only historical view of the political layer: given a target time,
 * return the political FeatureCollection as it would have appeared at that
 * time (BorderHistory stamps each edit in real time, `changedAt` defaults to now(); clients show the
 * dates on the realm's clock). An outline edited after that time comes from the change log's record of what the
 * edit replaced; edits older than the change log come from BorderHistory snapshots.
 *
 * Limitations: history is edit-driven, not authored-era-driven. Countries
 * with no recorded edits show their current border at every date. Full bitemporal
 * `validFrom`/`validTo` is a deferred follow-up.
 */
import * as z from "zod";
import { cachedPublicProcedure } from "~/server/api/trpc";
import { realmScopeInput, viewerRealmId } from "~/server/api/trpc/realm-scope";
import { mergeBordersAsOf } from "~/lib/maps/border-history-asof";
import { loadLayerWithFallback } from "~/server/modules/maps/layer-loader";
import { getZoomBucket } from "~/server/modules/maps/layer-lod";
import { roundToIxDay } from "~/lib/ixtime/day";

/** Most countries one realm's map can hold: a backstop on the history read, which returns one row per country. */
const MAX_HISTORY_ROWS = 5000;

export const borderHistoryProcedures = {
  /**
   * Political FeatureCollection as it appeared at the given time.
   * `ixTime` is epoch ms on BorderHistory's real-time stamps (the scrubber's value, inside `getHistoryRange`),
   * taken as the start of its day: the cache key is that day too, so one answer serves every scrub position
   * within it.
   */
  getWorldMapAsOf: cachedPublicProcedure
    .input(
      z.object({
        ixTime: z.number().finite().min(-8.64e15).max(8.64e15),
        zoom: z.number().min(0).max(20).optional(),
        ...realmScopeInput.shape,
      })
    )
    .query(async ({ ctx, input }) => {
      const asOf = new Date(roundToIxDay(input.ixTime));
      const realmId = await viewerRealmId(ctx, input.realm);

      const politicalFC = await loadLayerWithFallback(
        ctx.db,
        "political",
        getZoomBucket(input.zoom),
        realmId
      );

      if (!politicalFC) {
        return { type: "FeatureCollection" as const, features: [] };
      }

      const [history, replaced] = await Promise.all([
        // The latest snapshot per country whose border changed again since (otherwise today's border still stands)
        ctx.db.borderHistory.findMany({
          where: {
            changedAt: { lte: asOf },
            country: { realmId, borderHistory: { some: { changedAt: { gt: asOf } } } },
          },
          distinct: ["countryId"],
          orderBy: [{ countryId: "asc" }, { changedAt: "desc" }],
          take: MAX_HISTORY_ROWS,
          select: { countryId: true, geometry: true, changedAt: true },
        }),
        // The outline each feature's first later edit replaced, neighbours moved with a shared border included
        ctx.db.$queryRaw<Array<{ featureId: string; geometry: unknown }>>`
          SELECT DISTINCT ON (e.key) e.value->>'featureId' AS "featureId", e.value->'geometry' AS geometry
          FROM map_change_log l, jsonb_each(l.before) e
          WHERE l."realmId" = ${realmId} AND l."createdAt" > ${asOf}
            AND e.key LIKE 'MapLayer:%' AND e.value->>'layerType' = 'political'
          ORDER BY e.key, l."createdAt" ASC
          LIMIT ${MAX_HISTORY_ROWS}`,
      ]);

      const features = mergeBordersAsOf(
        politicalFC.features,
        history.map((h) => ({
          countryId: h.countryId,
          geometry: h.geometry,
          changedAt: h.changedAt,
        })),
        asOf,
        new Map(replaced.map((r) => [r.featureId, r.geometry]))
      );

      return { type: "FeatureCollection" as const, features };
    }),

  /**
   * Slider domain (real ms, as BorderHistory stamps edits): the viewed realm's earliest edit to now, and the
   * realm's id so the client dates the range on that realm's clock.
   * Returns `minTime: null` when the realm has no history yet (caller should hide
   * the scrubber in that case).
   */
  getHistoryRange: cachedPublicProcedure
    .input(realmScopeInput.optional())
    .query(async ({ ctx, input }) => {
      const realmId = await viewerRealmId(ctx, input?.realm);
      const earliest = await ctx.db.borderHistory.findFirst({
        where: { country: { realmId } },
        orderBy: { changedAt: "asc" },
        select: { changedAt: true },
      });
      return {
        minTime: earliest?.changedAt.getTime() ?? null,
        maxTime: Date.now(),
        realmId,
      };
    }),
};
