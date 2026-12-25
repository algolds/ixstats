import * as z from "zod";
import type { Prisma, PrismaClient } from "@prisma/client";
import type { Geometry } from "geojson";
import { rateLimitedPublicProcedure } from "~/server/api/trpc";
import { realmScopeInput, viewerRealmId } from "~/server/api/trpc/realm-scope";
import { featureIdToDisplayName } from "~/lib/maps/map-utils";
import { getZoneByColor, isLandBand } from "~/lib/maps/elevation-config";
import { climateZoneLabel, climateZoneOf } from "~/lib/maps/climate-zones";
import {
  parseRealmMapSettings,
  type ClimateKey,
  type RealmMapSettings,
} from "~/lib/maps/realm-map-settings";
import { normalizeFlagUrl } from "~/lib/flags/normalization";
import { CLIMATE_COLOR_MAP } from "./shared";
import { zoneRuleOf } from "~/lib/worldgen/climate-rules";
import { geometryContains } from "~/lib/worldgen/land-mask";
import { realmClimateAt } from "~/server/modules/maps/realm-climate";
import { realmDemElevation } from "~/server/modules/maps/realm-dem";

/**
 * Hard ceiling (ms) for point-in-polygon lookups. A slow/unindexed ST_Contains
 * over world-scale layer geometry must never hold a pooled DB connection long
 * enough to (a) saturate the browser's connection pool during map editing or
 * (b) outlive a short-lived Clerk JWT on a queued mutation — which manifested as
 * "province geometry won't save" (countryGeo.upsertSubdivision rejected
 * UNAUTHORIZED because the token expired while the request waited in the queue).
 */
const POINT_QUERY_TIMEOUT_MS = 8000;

/**
 * Run a spatial point lookup under a per-statement timeout. On timeout PostgreSQL
 * cancels the statement and this rejects; every caller already catches and degrades
 * gracefully to "no info at this point" (returns null / empty). SET LOCAL is scoped
 * to the surrounding transaction, so it cannot leak to other pooled queries.
 */
async function withPointQueryTimeout<T>(
  db: any,
  run: (tx: Prisma.TransactionClient) => Promise<T>
): Promise<T> {
  return db.$transaction(
    async (tx: any) => {
      await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = ${POINT_QUERY_TIMEOUT_MS}`);
      return run(tx);
    },
    { timeout: POINT_QUERY_TIMEOUT_MS + 4000, maxWait: POINT_QUERY_TIMEOUT_MS + 4000 }
  );
}

/**
 * A shape across 180° is stored in PostGIS as slivers round the world, so a row this wide is chosen by latitude
 * alone and judged on its GeoJSON by `holdsPoint`.
 */
const WIDE_ROW = "ST_XMax(geom_postgis) - ST_XMin(geom_postgis) > 180";
const WIDE_GEOMETRY = `CASE WHEN ${WIDE_ROW} THEN geometry END AS "wideGeometry"`;

/** SQL condition for the rows that may hold the point; the parameters are the numbers of its longitude and latitude. */
const nearPoint = (lng: number, lat: number) =>
  `geom_postgis && ST_MakeEnvelope(-180, $${lat}, 180, $${lat}, 4326)
   AND (${WIDE_ROW} OR ST_Contains(geom_postgis, ST_SetSRID(ST_MakePoint($${lng}, $${lat}), 4326)))`;

type Candidate = { wideGeometry: Geometry | null };

/** A narrow row was already judged by PostGIS; a wide one is judged here. */
const holdsPoint = ({ wideGeometry }: Candidate, lng: number, lat: number) =>
  !wideGeometry || geometryContains(wideGeometry, lng, lat);

type PointLayer = { properties: Record<string, unknown> };

/**
 * Elevation zone at the point; stored metadata wins, the fill colour fills in what is missing. A land-only band
 * (a realm whose art has no elevations) says so instead of claiming the elevations of the band it looks like.
 */
function elevationInfo(altitude: PointLayer | undefined) {
  if (!altitude) return null;
  const props = altitude.properties ?? {};
  const fill = (props.fill as string) ?? null;
  const zone = fill && !isLandBand(props) ? getZoneByColor(fill) : null;
  return {
    zoneId: (props.zoneId as string) ?? zone?.zoneId ?? null,
    zoneName: (props.zoneName as string) ?? zone?.zoneName ?? null,
    elevationMin: (props.elevationMin as number) ?? zone?.elevationMin ?? null,
    elevationMax: (props.elevationMax as number) ?? zone?.elevationMax ?? null,
    elevationLabel:
      (props.elevationLabel as string) ??
      (zone ? `${zone.elevationMin}-${zone.elevationMax}m` : null),
    color: fill ?? zone?.color ?? null,
  };
}

/** Climate zone at the point: through the realm's climate key when it has one, else Ixnay's Trewartha colours. */
function climateInfo(climate: PointLayer | undefined, key: ClimateKey | null) {
  if (!climate) return null;
  const props = climate.properties ?? {};
  const fill = (props.fill as string) ?? null;
  const zone = key ? climateZoneOf(key, props) : null;
  if (zone) return { climateId: zone.code, climateName: climateZoneLabel(zone), color: fill };
  const derivedName = fill && !key ? CLIMATE_COLOR_MAP[fill.toLowerCase()] : null;
  return {
    climateId: (props.climateId as string) ?? null,
    climateName: (props.climateName as string) ?? derivedName ?? null,
    color: fill,
  };
}

/**
 * The point's months, bent to the zone found there; null at sea, and whenever the climate part fails, so that it
 * never costs the pin. Climate and political shapes run out over the sea, so with an elevation model only an
 * altitude shape makes a spot below sea level land (a depression); without one, the sea is where nothing is drawn.
 */
async function monthlyClimateAt(
  realmId: string,
  settings: RealmMapSettings,
  { lng, lat }: { lng: number; lat: number },
  layers: { layerType: string }[],
  climate: PointLayer | undefined,
  height: { metres: number; belowSea: boolean } | null
) {
  const atSea = height
    ? height.belowSea && !layers.some((layer) => layer.layerType === "altitudes")
    : layers.length === 0;
  if (atSea) return null;
  try {
    const rule = climate ? zoneRuleOf(settings.climateKey, climate.properties) : null;
    return await realmClimateAt(realmId, settings, lng, lat, rule, height?.metres ?? null);
  } catch {
    return null;
  }
}

/** The approved subdivision containing the point, or null (also when PostGIS data is not there yet). */
async function findSubdivisionAt(db: PrismaClient, countryId: string, lng: number, lat: number) {
  try {
    const rows = await withPointQueryTimeout(db, (tx) =>
      tx.$queryRawUnsafe<Array<{ id: string; name: string; type: string | null } & Candidate>>(
        `SELECT id, name, type, ${WIDE_GEOMETRY} FROM subdivisions
               WHERE "countryId" = $1 AND status = 'approved'
                 AND geom_postgis IS NOT NULL
                 AND ${nearPoint(2, 3)}`,
        countryId,
        lng,
        lat
      )
    );
    const found = rows.find((row) => holdsPoint(row, lng, lat));
    return found ? { id: found.id, name: found.name, type: found.type } : null;
  } catch {
    return null;
  }
}

export const pointQueryProcedures = {
  /**
   * Get comprehensive info at a map point: elevation, climate, country, subdivision.
   * Queries all relevant layers via PostGIS ST_Contains in a single call.
   */
  getPointInfo: rateLimitedPublicProcedure
    .input(
      z.object({
        lng: z.number().min(-180).max(180),
        lat: z.number().min(-90).max(90),
        ...realmScopeInput.shape,
      })
    )
    .query(async ({ ctx, input }) => {
      try {
        // Query the viewed realm's altitude, climate, and political layers + settings once in parallel
        const realmId = await viewerRealmId(ctx, input.realm);
        const [candidates, realmRow] = await Promise.all([
          withPointQueryTimeout(ctx.db, (tx) =>
            tx.$queryRawUnsafe<
              Array<
                {
                  layerType: string;
                  featureId: string;
                  displayName: string | null;
                  properties: Record<string, unknown>;
                  countryId: string | null;
                } & Candidate
              >
            >(
              `SELECT "layerType", "featureId", "displayName", properties, "countryId", ${WIDE_GEOMETRY}
             FROM map_layers
             WHERE "isActive" = true
               AND geom_postgis IS NOT NULL
               AND "layerType" IN ('altitudes', 'climate', 'political')
               AND "worldId" = $3
               AND ${nearPoint(1, 2)}`,
              input.lng,
              input.lat,
              realmId
            )
          ),
          ctx.db.realm.findUnique({ where: { id: realmId }, select: { settings: true } }),
        ]);

        const layerResults = candidates.filter((row) => holdsPoint(row, input.lng, input.lat));
        const mapSettings = parseRealmMapSettings(realmRow?.settings);
        const political = layerResults.find((r) => r.layerType === "political");
        const climate = layerResults.find((r) => r.layerType === "climate");
        const climateKey = climate ? (mapSettings.climateKey ?? null) : null;

        const [countryInfo, subdivision, height] = await Promise.all([
          political?.countryId
            ? ctx.db.country.findUnique({
                where: { id: political.countryId },
                select: { id: true, name: true, slug: true, flag: true },
              })
            : Promise.resolve(null),
          political?.countryId
            ? findSubdivisionAt(ctx.db, political.countryId, input.lng, input.lat)
            : Promise.resolve(null),
          realmDemElevation(
            ctx.db,
            realmId,
            input.lng,
            input.lat,
            realmRow?.settings ?? null
          ).catch(() => null),
        ]);
        return {
          coordinates: { lng: input.lng, lat: input.lat },
          elevation: elevationInfo(layerResults.find((r) => r.layerType === "altitudes")),
          /** Metres from the realm's elevation model (negative under the sea); null without one. */
          elevationMetres: height?.metres ?? null,
          /** The server rounded `elevationMetres` to 100 m: the realm's heights come from bands. */
          elevationApproximate: height?.approximate ?? false,
          /** The unrounded height is below sea level (a shallow sea can round to 0 m). */
          elevationBelowSea: height?.belowSea ?? false,
          climate: climateInfo(climate, climateKey),
          /** Temperature and rain through the year; null at sea and without the realm's climate file. */
          monthlyClimate: await monthlyClimateAt(
            realmId,
            mapSettings,
            input,
            layerResults,
            climate,
            height
          ),
          country: political
            ? {
                featureId: political.featureId,
                displayName: political.displayName || featureIdToDisplayName(political.featureId),
                countryId: political.countryId,
                ...(countryInfo
                  ? {
                      name: countryInfo.name,
                      slug: countryInfo.slug,
                      flag: normalizeFlagUrl(countryInfo.flag),
                    }
                  : {}),
              }
            : null,
          subdivision,
        };
      } catch {
        // PostGIS not available or geometry not synced
        return {
          coordinates: { lng: input.lng, lat: input.lat },
          elevation: null,
          climate: null,
          monthlyClimate: null,
          country: null,
          subdivision: null,
        };
      }
    }),
};
