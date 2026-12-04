/**
 * Measured Map Facts & Sync (Batch 5: Sync and control):
 * Computes measured facts (area, coastline length, regions, capital, largest cities) directly from the
 * live realm map, pushes them to Country + NationalIdentity when the realm uses `factsSource: "map"`,
 * and detects mismatches for "Needs attention" when the realm uses `factsSource: "player"`.
 */
import type { PrismaClient } from "@prisma/client";
import type { Geometry } from "geojson";
import { EARTH_RADIUS_KM, polygonalAreaSqKm } from "~/lib/maps/planet";
import { realmFactsSource, realmRadiusKm, type MapFactsSource } from "~/lib/maps/realm-map-settings";

const SQ_KM_TO_SQ_MI = 0.386102;
const AREA_MISMATCH_RATIO = 0.1; // 10%
const AREA_MISMATCH_MIN_KM2 = 50;

export interface MeasuredCitySummary {
  id: string;
  name: string;
  population: number | null;
  isNationalCapital: boolean;
}

export interface FactMismatch {
  countryId: string;
  countryName: string;
  field: "area" | "capital" | "largestCity";
  measured: string;
  stated: string;
}

export interface CountryMeasuredFacts {
  countryId: string;
  countryName: string;
  realmId: string;
  factsSource: MapFactsSource;
  measuredAreaSqKm: number | null;
  statedAreaSqKm: number | null;
  coastlineKm: number | null;
  regionCount: number;
  regionNames: string[];
  capital: MeasuredCitySummary | null;
  statedCapital: string | null;
  largestCities: MeasuredCitySummary[];
  statedLargestCity: string | null;
  mismatches: FactMismatch[];
}

function asPolygonal(raw: unknown): Geometry | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const g = raw as { type?: unknown };
  return g.type === "Polygon" || g.type === "MultiPolygon" ? (raw as Geometry) : null;
}

function sameText(a: string | null | undefined, b: string | null | undefined): boolean {
  return (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase();
}

function formatKm2(km2: number): string {
  return `${Math.round(km2).toLocaleString("en-US")} km²`;
}

function compareFacts(params: {
  countryId: string;
  countryName: string;
  measuredAreaSqKm: number | null;
  statedAreaSqKm: number | null;
  capitalName: string | null;
  statedCapital: string | null;
  largestCityName: string | null;
  statedLargestCity: string | null;
}): FactMismatch[] {
  const out: FactMismatch[] = [];
  const {
    countryId,
    countryName,
    measuredAreaSqKm,
    statedAreaSqKm,
    capitalName,
    statedCapital,
    largestCityName,
    statedLargestCity,
  } = params;

  if (measuredAreaSqKm && measuredAreaSqKm > 0 && statedAreaSqKm && statedAreaSqKm > 0) {
    const diff = Math.abs(measuredAreaSqKm - statedAreaSqKm);
    const ratio = diff / Math.max(measuredAreaSqKm, statedAreaSqKm);
    if (ratio > AREA_MISMATCH_RATIO && diff > AREA_MISMATCH_MIN_KM2) {
      out.push({
        countryId,
        countryName,
        field: "area",
        measured: formatKm2(measuredAreaSqKm),
        stated: formatKm2(statedAreaSqKm),
      });
    }
  }
  if (capitalName && statedCapital && !sameText(capitalName, statedCapital)) {
    out.push({
      countryId,
      countryName,
      field: "capital",
      measured: capitalName,
      stated: statedCapital,
    });
  }
  if (largestCityName && statedLargestCity && !sameText(largestCityName, statedLargestCity)) {
    out.push({
      countryId,
      countryName,
      field: "largestCity",
      measured: largestCityName,
      stated: statedLargestCity,
    });
  }
  return out;
}

function layerAreaSqKm(
  layers: ReadonlyArray<{ areaSqKm: number | null; geometry: unknown }>,
  radiusKm: number
): number | null {
  let total = 0;
  for (const layer of layers) {
    // Stored MapLayer.areaSqKm is already scaled to the realm's configured planet radius at write time.
    if (typeof layer.areaSqKm === "number" && layer.areaSqKm > 0) {
      total += layer.areaSqKm;
      continue;
    }
    const geom = asPolygonal(layer.geometry);
    if (geom) total += polygonalAreaSqKm(geom, radiusKm);
  }
  return total > 0 ? Math.round(total) : null;
}

/** Computes live measured facts for a single nation from the realm's map tables. */
export async function computeCountryMeasuredFacts(
  db: PrismaClient,
  countryId: string
): Promise<CountryMeasuredFacts | null> {
  const country = await db.country.findUnique({
    where: { id: countryId },
    select: {
      id: true,
      name: true,
      realmId: true,
      landArea: true,
      areaSqMi: true,
      coastlineKm: true,
      nationalIdentity: {
        select: { capitalCity: true, largestCity: true },
      },
    },
  });
  if (!country) return null;

  const [realm, layers, subdivisions, cities, geoProfile] = await Promise.all([
    db.realm.findUnique({ where: { id: country.realmId }, select: { settings: true } }),
    db.mapLayer.findMany({
      where: { realmId: country.realmId, countryId, layerType: "political", isActive: true },
      select: { id: true, areaSqKm: true },
    }),
    db.subdivision.findMany({
      where: { countryId, status: "approved" },
      select: { name: true },
      orderBy: { name: "asc" },
      take: 500,
    }),
    db.city.findMany({
      where: { countryId, status: "approved" },
      select: { id: true, name: true, population: true, isNationalCapital: true },
      orderBy: [{ population: { sort: "desc", nulls: "last" } }, { name: "asc" }],
      take: 25,
    }),
    db.countryGeoProfile?.findUnique({
      where: { countryId },
      select: { coastlineKm: true },
    }) ?? Promise.resolve(null),
  ]);

  const radiusKm = realmRadiusKm(realm?.settings);
  const factsSource = realmFactsSource(realm?.settings);
  // Geometry is heavy; only rows without a cached area need it.
  const uncached = layers.filter((l) => !(typeof l.areaSqKm === "number" && l.areaSqKm > 0)).map((l) => l.id);
  const shapes = uncached.length
    ? await db.mapLayer.findMany({ where: { id: { in: uncached } }, select: { areaSqKm: true, geometry: true } })
    : [];
  const measuredAreaSqKm = layerAreaSqKm([...layers.map((l) => ({ ...l, geometry: null })), ...shapes], radiusKm);
  const statedAreaSqKm =
    country.landArea ?? (country.areaSqMi ? Math.round(country.areaSqMi / SQ_KM_TO_SQ_MI) : null);

  const rawCoast = geoProfile?.coastlineKm ?? country.coastlineKm ?? null;
  const coastlineKm = rawCoast !== null ? Math.round(rawCoast) : null;

  const capital = cities.find((c) => c.isNationalCapital) ?? null;
  const largestCities = cities.slice(0, 5);
  const topCity = largestCities[0] ?? null;

  const mismatches = compareFacts({
    countryId: country.id,
    countryName: country.name,
    measuredAreaSqKm,
    statedAreaSqKm,
    capitalName: capital?.name ?? null,
    statedCapital: country.nationalIdentity?.capitalCity ?? null,
    largestCityName: topCity?.name ?? null,
    statedLargestCity: country.nationalIdentity?.largestCity ?? null,
  });

  return {
    countryId: country.id,
    countryName: country.name,
    realmId: country.realmId,
    factsSource,
    measuredAreaSqKm,
    statedAreaSqKm,
    coastlineKm,
    regionCount: subdivisions.length,
    regionNames: subdivisions.slice(0, 20).map((s) => s.name),
    capital,
    statedCapital: country.nationalIdentity?.capitalCity ?? null,
    largestCities,
    statedLargestCity: country.nationalIdentity?.largestCity ?? null,
    mismatches,
  };
}

/**
 * Pushes measured map facts onto `Country` and `NationalIdentity`.
 * Runs automatically when the realm uses `factsSource === "map"`, or explicitly when `force: true`.
 */
export async function syncMeasuredFactsToCountry(
  db: PrismaClient,
  countryId: string,
  options: { force?: boolean } = {}
): Promise<{ applied: boolean; facts: CountryMeasuredFacts | null }> {
  const facts = await computeCountryMeasuredFacts(db, countryId);
  if (!facts) return { applied: false, facts: null };
  if (!options.force && facts.factsSource !== "map") {
    return { applied: false, facts };
  }

  const countryPatch: { landArea?: number; areaSqMi?: number; coastlineKm?: number } = {};
  if (facts.measuredAreaSqKm !== null && facts.measuredAreaSqKm > 0) {
    countryPatch.landArea = facts.measuredAreaSqKm;
    countryPatch.areaSqMi = Math.round(facts.measuredAreaSqKm * SQ_KM_TO_SQ_MI);
  }
  if (facts.coastlineKm !== null) {
    countryPatch.coastlineKm = facts.coastlineKm;
  }

  const topCity = facts.largestCities[0] ?? null;
  const identityPatch: {
    capitalCity?: string;
    capitalCityId?: string;
    largestCity?: string;
    largestCityId?: string;
  } = {};
  if (facts.capital) {
    identityPatch.capitalCity = facts.capital.name;
    identityPatch.capitalCityId = facts.capital.id;
  }
  if (topCity) {
    identityPatch.largestCity = topCity.name;
    identityPatch.largestCityId = topCity.id;
  }

  if (Object.keys(countryPatch).length > 0) {
    await db.country.update({ where: { id: countryId }, data: countryPatch });
  }
  if (Object.keys(identityPatch).length > 0) {
    await db.nationalIdentity.upsert({
      where: { countryId },
      update: identityPatch,
      create: { countryId, countryName: facts.countryName, ...identityPatch },
    });
  }

  return { applied: true, facts };
}

/**
 * Detects mismatches between measured map facts and stated nation records across a realm.
 * Only surfaces mismatches when the realm is in `"player"` mode ("players state their own").
 */
export async function detectRealmFactMismatches(
  db: PrismaClient,
  realmId: string
): Promise<{ factsSource: MapFactsSource; mismatches: FactMismatch[] }> {
  const realm = await db.realm.findUnique({ where: { id: realmId }, select: { settings: true } });
  const factsSource = realmFactsSource(realm?.settings);
  const radiusKm = realmRadiusKm(realm?.settings) || EARTH_RADIUS_KM;

  const [countries, layers, cities] = await Promise.all([
    db.country.findMany({
      where: { realmId },
      select: {
        id: true,
        name: true,
        landArea: true,
        areaSqMi: true,
        nationalIdentity: { select: { capitalCity: true, largestCity: true } },
      },
      take: 500,
    }),
    db.mapLayer.findMany({
      where: { realmId, layerType: "political", isActive: true, countryId: { not: null } },
      select: { id: true, countryId: true, areaSqKm: true },
      take: 2000,
    }),
    db.city.findMany({
      where: { country: { realmId }, status: "approved" },
      select: { countryId: true, name: true, population: true, isNationalCapital: true },
      orderBy: [{ population: { sort: "desc", nulls: "last" } }, { name: "asc" }],
      take: 5000,
    }),
  ]);

  // Only load heavy polygon geometry for layers missing a cached `areaSqKm`.
  const missingAreaIds = layers
    .filter((l) => !(typeof l.areaSqKm === "number" && l.areaSqKm > 0) && typeof l.id === "string")
    .map((l) => l.id);
  const geomById = new Map<string, unknown>();
  if (missingAreaIds.length > 0) {
    const withGeom = await db.mapLayer.findMany({
      where: { id: { in: missingAreaIds } },
      select: { id: true, geometry: true },
    });
    for (const row of withGeom) geomById.set(row.id, row.geometry);
  }

  const layersByCountry = new Map<string, Array<{ areaSqKm: number | null; geometry: unknown }>>();
  for (const l of layers) {
    if (!l.countryId) continue;
    const arr = layersByCountry.get(l.countryId) ?? [];
    arr.push({
      areaSqKm: l.areaSqKm,
      geometry: (l as { geometry?: unknown }).geometry ?? geomById.get(l.id) ?? null,
    });
    layersByCountry.set(l.countryId, arr);
  }

  const citiesByCountry = new Map<
    string,
    Array<{ name: string; population: number | null; isNationalCapital: boolean }>
  >();
  for (const c of cities) {
    const arr = citiesByCountry.get(c.countryId) ?? [];
    arr.push(c);
    citiesByCountry.set(c.countryId, arr);
  }

  const mismatches: FactMismatch[] = [];
  for (const country of countries) {
    const cLayers = layersByCountry.get(country.id);
    if (!cLayers || cLayers.length === 0) continue;
    const cCities = citiesByCountry.get(country.id) ?? [];
    const capital = cCities.find((c) => c.isNationalCapital) ?? null;
    const topCity = cCities[0] ?? null;
    const measuredAreaSqKm = layerAreaSqKm(cLayers, radiusKm);
    const statedAreaSqKm =
      country.landArea ?? (country.areaSqMi ? Math.round(country.areaSqMi / SQ_KM_TO_SQ_MI) : null);

    mismatches.push(
      ...compareFacts({
        countryId: country.id,
        countryName: country.name,
        measuredAreaSqKm,
        statedAreaSqKm,
        capitalName: capital?.name ?? null,
        statedCapital: country.nationalIdentity?.capitalCity ?? null,
        largestCityName: topCity?.name ?? null,
        statedLargestCity: country.nationalIdentity?.largestCity ?? null,
      })
    );
  }

  return { factsSource, mismatches };
}
