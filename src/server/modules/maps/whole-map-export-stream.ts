/**
 * Streaming whole-realm GeoJSON export in 500-row keyset-paginated DB chunks (Plan 473).
 * Streams directly to HTTP clients via a pull-driven Web `ReadableStream`, so the full GeoJSON is never buffered in RAM.
 */
import type { PrismaClient } from "@prisma/client";
import type { Feature, Geometry } from "geojson";
import { resolveSourceRealmIdForDraft } from "./map-draft-guard";
import { acquireExportSlot } from "./render-limits";
import { summarizeWholeRealmExport, type WholeMapCollectionKind } from "./whole-map-export-summary";

const STREAM_PAGE_SIZE = 500;

function asGeometry(raw: unknown): Geometry | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const g = raw as { type?: unknown };
  return typeof g.type === "string" ? (raw as Geometry) : null;
}

function asPoint(raw: unknown): Geometry | null {
  if (!Array.isArray(raw) || raw.length < 2) return null;
  const lng = Number(raw[0]);
  const lat = Number(raw[1]);
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
  return { type: "Point", coordinates: [lng, lat] };
}

function asObj(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === "object" && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};
}

async function* keysetPages<Row extends { id: string }>(
  fetchPage: (cursorId: string | undefined, take: number) => Promise<Row[]>
): AsyncGenerator<Row[]> {
  let cursorId: string | undefined;
  const seen = new Set<string>();
  while (true) {
    const rows = await fetchPage(cursorId, STREAM_PAGE_SIZE);
    if (rows.length === 0) break;
    const fresh = rows.filter((r) => !seen.has(r.id));
    if (fresh.length === 0) break;
    for (const r of fresh) seen.add(r.id);
    yield fresh;
    if (rows.length < STREAM_PAGE_SIZE) break;
    cursorId = rows[rows.length - 1]!.id;
  }
}

export interface StreamingWholeMapExport {
  realmSlug: string;
  realmName: string;
  mapVersion: number;
  filename: string;
  stream: ReadableStream<Uint8Array>;
}

/**
 * Streams a complete whole-map GeoJSON FeatureCollection in 500-row keyset-paginated DB chunks
 * so large realms (~300 nations, ~3,000 regions, 10k+ features) never buffer the whole JSON in RAM.
 */
const EXPORT_IDLE_TIMEOUT_MS = 20_000;
const EXPORT_MAX_DURATION_MS = 90_000;

export async function createWholeRealmGeoJsonStream(
  db: PrismaClient,
  realmId: string
): Promise<StreamingWholeMapExport> {
  // Acquire an export concurrency slot BEFORE returning the stream so RenderBusyError yields HTTP 503.
  const releaseSlot = await acquireExportSlot();
  let summary: Awaited<ReturnType<typeof summarizeWholeRealmExport>>;
  let countryRealmId: string;
  try {
    [summary, countryRealmId] = await Promise.all([
      summarizeWholeRealmExport(db, realmId),
      resolveSourceRealmIdForDraft(db, realmId),
    ]);
  } catch (err) {
    releaseSlot();
    throw err;
  }
  const encoder = new TextEncoder();

  const header = `{"type":"FeatureCollection","metadata":${JSON.stringify({
    realm: summary.realmSlug,
    realmName: summary.realmName,
    mapVersion: summary.mapVersion,
    exportedAt: new Date().toISOString(),
    counts: summary.counts,
  })},"features":[`;

  let emitted = 0;
  const feature = (f: Feature) => `${emitted++ === 0 ? "" : ","}${JSON.stringify(f)}`;

  async function* produce(): AsyncGenerator<string> {
    yield header;

    // 1. Map layers (political, background, rivers, lakes)
    for await (const page of keysetPages((cursor, take) =>
      db.mapLayer.findMany({
        where: {
          realmId,
          isActive: true,
          layerType: { in: ["political", "background", "rivers", "lakes"] },
          ...(cursor ? { id: { gt: cursor } } : {}),
        },
        orderBy: { id: "asc" },
        take,
        select: {
          id: true,
          layerType: true,
          featureId: true,
          displayName: true,
          countryId: true,
          areaSqKm: true,
          properties: true,
          geometry: true,
          country: { select: { name: true, slug: true, flag: true, wikiPageTitle: true } },
        },
      })
    )) {
      for (const row of page) {
        const geometry = asGeometry(row.geometry);
        if (!geometry) continue;
        const props = asObj(row.properties);
        if (row.layerType === "political") {
          yield feature({
            type: "Feature",
            id: `nation:${row.featureId}`,
            geometry,
            properties: {
              collection: "nation" satisfies WholeMapCollectionKind,
              featureId: row.featureId,
              countryId: row.countryId,
              name: row.country?.name ?? row.displayName ?? row.featureId,
              slug: row.country?.slug ?? null,
              flag: row.country?.flag ?? null,
              wikiPageTitle: row.country?.wikiPageTitle ?? null,
              fill: typeof props.fill === "string" ? props.fill : null,
              areaSqKm: row.areaSqKm,
            },
          });
        } else if (row.layerType === "background") {
          yield feature({
            type: "Feature",
            id: `landmass:${row.featureId}`,
            geometry,
            properties: {
              collection: "landmass" satisfies WholeMapCollectionKind,
              featureId: row.featureId,
              name: row.displayName ?? "Landmass",
            },
          });
        } else if (row.layerType === "rivers" || row.layerType === "lakes") {
          yield feature({
            type: "Feature",
            id: `water-layer:${row.layerType}:${row.featureId}`,
            geometry,
            properties: {
              collection: "water" satisfies WholeMapCollectionKind,
              waterKind: row.layerType === "rivers" ? "river" : "lake",
              featureId: row.featureId,
              name: row.displayName ?? null,
            },
          });
        }
      }
    }

    // 2. Subdivisions
    for await (const page of keysetPages((cursor, take) =>
      db.subdivision.findMany({
        where: {
          country: { realmId: countryRealmId },
          status: "approved",
          ...(cursor ? { id: { gt: cursor } } : {}),
        },
        orderBy: { id: "asc" },
        take,
        select: {
          id: true,
          countryId: true,
          name: true,
          type: true,
          level: true,
          color: true,
          areaSqKm: true,
          population: true,
          geometry: true,
        },
      })
    )) {
      for (const sub of page) {
        const geometry = asGeometry(sub.geometry);
        if (!geometry) continue;
        yield feature({
          type: "Feature",
          id: `region:${sub.id}`,
          geometry,
          properties: {
            collection: "region" satisfies WholeMapCollectionKind,
            id: sub.id,
            countryId: sub.countryId,
            name: sub.name,
            regionType: sub.type,
            level: sub.level,
            color: sub.color,
            areaSqKm: sub.areaSqKm,
            population: sub.population,
          },
        });
      }
    }

    // 3. Cities
    for await (const page of keysetPages((cursor, take) =>
      db.city.findMany({
        where: {
          country: { realmId: countryRealmId },
          status: "approved",
          ...(cursor ? { id: { gt: cursor } } : {}),
        },
        orderBy: { id: "asc" },
        take,
        select: {
          id: true,
          countryId: true,
          subdivisionId: true,
          name: true,
          type: true,
          population: true,
          isNationalCapital: true,
          isSubdivisionCapital: true,
          wikiPageTitle: true,
          coordinates: true,
        },
      })
    )) {
      for (const city of page) {
        const geometry = asPoint(city.coordinates);
        if (!geometry) continue;
        yield feature({
          type: "Feature",
          id: `city:${city.id}`,
          geometry,
          properties: {
            collection: "city" satisfies WholeMapCollectionKind,
            id: city.id,
            countryId: city.countryId,
            subdivisionId: city.subdivisionId,
            name: city.name,
            cityType: city.type,
            population: city.population,
            isNationalCapital: city.isNationalCapital,
            isSubdivisionCapital: city.isSubdivisionCapital,
            wikiPageTitle: city.wikiPageTitle,
          },
        });
      }
    }

    // 4. POIs
    for await (const page of keysetPages((cursor, take) =>
      db.pointOfInterest.findMany({
        where: {
          country: { realmId: countryRealmId },
          status: "approved",
          ...(cursor ? { id: { gt: cursor } } : {}),
        },
        orderBy: { id: "asc" },
        take,
        select: {
          id: true,
          countryId: true,
          subdivisionId: true,
          name: true,
          category: true,
          description: true,
          wikiPageTitle: true,
          coordinates: true,
        },
      })
    )) {
      for (const poi of page) {
        const geometry = asPoint(poi.coordinates);
        if (!geometry) continue;
        yield feature({
          type: "Feature",
          id: `place:${poi.id}`,
          geometry,
          properties: {
            collection: "place" satisfies WholeMapCollectionKind,
            id: poi.id,
            countryId: poi.countryId,
            subdivisionId: poi.subdivisionId,
            name: poi.name,
            category: poi.category,
            description: poi.description,
            wikiPageTitle: poi.wikiPageTitle,
          },
        });
      }
    }

    // 5. Named rivers
    for await (const page of keysetPages((cursor, take) =>
      db.namedRiver.findMany({
        where: {
          OR: [{ realmId }, { country: { realmId: countryRealmId } }],
          status: "approved",
          ...(cursor ? { id: { gt: cursor } } : {}),
        },
        orderBy: { id: "asc" },
        take,
        select: {
          id: true,
          countryId: true,
          name: true,
          lengthKm: true,
          wikiPageTitle: true,
          geometry: true,
        },
      })
    )) {
      for (const river of page) {
        const geometry = asGeometry(river.geometry);
        if (!geometry) continue;
        yield feature({
          type: "Feature",
          id: `river:${river.id}`,
          geometry,
          properties: {
            collection: "water" satisfies WholeMapCollectionKind,
            waterKind: "river",
            id: river.id,
            countryId: river.countryId,
            scope: river.countryId ? "nation" : "realm",
            name: river.name,
            lengthKm: river.lengthKm,
            wikiPageTitle: river.wikiPageTitle,
          },
        });
      }
    }

    // 6. Named lakes
    for await (const page of keysetPages((cursor, take) =>
      db.namedLake.findMany({
        where: {
          OR: [{ realmId }, { country: { realmId: countryRealmId } }],
          status: "approved",
          ...(cursor ? { id: { gt: cursor } } : {}),
        },
        orderBy: { id: "asc" },
        take,
        select: {
          id: true,
          countryId: true,
          name: true,
          areaSqKm: true,
          maxDepthM: true,
          wikiPageTitle: true,
          geometry: true,
        },
      })
    )) {
      for (const lake of page) {
        const geometry = asGeometry(lake.geometry);
        if (!geometry) continue;
        yield feature({
          type: "Feature",
          id: `lake:${lake.id}`,
          geometry,
          properties: {
            collection: "water" satisfies WholeMapCollectionKind,
            waterKind: "lake",
            id: lake.id,
            countryId: lake.countryId,
            scope: lake.countryId ? "nation" : "realm",
            name: lake.name,
            areaSqKm: lake.areaSqKm,
            maxDepthM: lake.maxDepthM,
            wikiPageTitle: lake.wikiPageTitle,
          },
        });
      }
    }

    // 7. Approved map labels
    for await (const page of keysetPages((cursor, take) =>
      db.mapLabel.findMany({
        where: {
          OR: [{ realmId }, { country: { realmId: countryRealmId } }],
          status: "approved",
          ...(cursor ? { id: { gt: cursor } } : {}),
        },
        orderBy: { id: "asc" },
        take,
        select: {
          id: true,
          countryId: true,
          text: true,
          labelType: true,
          fontSize: true,
          color: true,
          rotation: true,
          coordinates: true,
        },
      })
    )) {
      for (const label of page) {
        const geometry = asPoint(label.coordinates);
        if (!geometry) continue;
        yield feature({
          type: "Feature",
          id: `label:${label.id}`,
          geometry,
          properties: {
            collection: "label" satisfies WholeMapCollectionKind,
            id: label.id,
            countryId: label.countryId,
            scope: label.countryId ? "nation" : "realm",
            text: label.text,
            labelType: label.labelType,
            fontSize: label.fontSize,
            color: label.color,
            rotation: label.rotation,
          },
        });
      }
    }

    // 8. Transport routes
    if (typeof db.transportRoute?.findMany === "function") {
      for await (const page of keysetPages((cursor, take) =>
        db.transportRoute.findMany({
          where: {
            OR: [{ realmId }, { country: { realmId: countryRealmId } }],
            ...(cursor ? { id: { gt: cursor } } : {}),
          },
          orderBy: { id: "asc" },
          take,
          select: {
            id: true,
            countryId: true,
            name: true,
            routeType: true,
            geometry: true,
          },
        })
      )) {
        for (const route of page) {
          const geometry = asGeometry(route.geometry);
          if (!geometry) continue;
          yield feature({
            type: "Feature",
            id: `route:${route.id}`,
            geometry,
            properties: {
              collection: "route" satisfies WholeMapCollectionKind,
              id: route.id,
              countryId: route.countryId,
              scope: route.countryId ? "nation" : "realm",
              name: route.name,
              routeType: route.routeType,
            },
          });
        }
      }
    }

    yield "]}";
  }

  const chunks = produce();
  let finished = false;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  let totalTimer: ReturnType<typeof setTimeout> | null = null;
  let activeController: ReadableStreamDefaultController<Uint8Array> | null = null;

  const cleanup = () => {
    if (finished) return;
    finished = true;
    if (idleTimer) clearTimeout(idleTimer);
    if (totalTimer) clearTimeout(totalTimer);
    idleTimer = null;
    totalTimer = null;
    releaseSlot();
  };

  const abortOnTimeout = (reason: string) => {
    if (finished) return;
    cleanup();
    try {
      activeController?.error(new Error(reason));
    } catch {
      // stream already closed/errored
    }
    void chunks.return(undefined);
  };

  const resetIdleTimer = () => {
    if (idleTimer) clearTimeout(idleTimer);
    if (!finished) {
      idleTimer = setTimeout(() => abortOnTimeout("Export stream idle timeout"), EXPORT_IDLE_TIMEOUT_MS);
    }
  };

  totalTimer = setTimeout(() => abortOnTimeout("Export stream duration limit exceeded"), EXPORT_MAX_DURATION_MS);
  resetIdleTimer();

  // pull, not start: the next rows are read only once the client has taken the last ones, so a slow download
  // never queues the whole export in memory
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      activeController = controller;
    },
    async pull(controller) {
      activeController = controller;
      if (finished) return;
      resetIdleTimer();
      try {
        const next = await chunks.next();
        if (finished) return;
        if (next.done) {
          cleanup();
          controller.close();
        } else {
          controller.enqueue(encoder.encode(next.value));
          resetIdleTimer();
        }
      } catch (err) {
        cleanup();
        controller.error(err);
      }
    },
    async cancel() {
      cleanup();
      await chunks.return(undefined);
    },
  });

  return {
    realmSlug: summary.realmSlug,
    realmName: summary.realmName,
    mapVersion: summary.mapVersion,
    filename: summary.filename,
    stream,
  };
}
