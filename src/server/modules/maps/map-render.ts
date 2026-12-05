/**
 * Server-side map render pipeline (Batch 4: Output):
 * Reads straight from the live realm map tables (`MapLayer`, `Subdivision`, `City`, `MapLabel`, `Realm.settings.map`),
 * composes vector SVG, and converts to PNG or print-ready PDF using `sharp`.
 */
import { createHash } from "crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import type { Geometry } from "geojson";
import { bbox as turfBBox } from "@turf/bbox";
import sharp from "sharp";
import { EARTH_RADIUS_KM } from "~/lib/maps/planet";
import { parseRealmMapSettings } from "~/lib/maps/realm-map-settings";
import { pickRealmStyle } from "~/lib/maps/realm-map-styles";
import {
  EXPORT_TEMPLATE_SPECS,
  type ExportDpi,
  type ExportFormat,
  type ExportTemplateId,
} from "~/lib/maps/export-templates";
import { resolveRateLimitIdentifier } from "~/server/api/trpc/rate-limit-identity";
import { getColorForFeature } from "./layer-loader";
import { resolveSourceRealmIdForDraft } from "./map-draft-guard";
import { onMapInvalidated } from "~/server/shared/map-invalidation";
import { parseCentroidCoords } from "./layer-geometry";
import { PromiseCache, RenderBusyError, withRenderSlot } from "./render-limits";
import {
  composeMapSvg,
  type MapRenderScene,
  type RenderCityFeature,
  type RenderLabelFeature,
  type RenderLayerFeature,
} from "./map-render-svg";

const MAX_RENDER_PX = 4800;
const RENDER_CACHE_MAX = 48;
const RENDER_CACHE_MAX_BYTES = 64 * 1024 * 1024;
const RENDER_CACHE_TTL_MS = 10 * 60_000;
/** Free-text title, subtitle and attribution are clamped to this many characters. */
export const MAX_RENDER_TEXT_CHARS = 120;
const RENDER_RATE_WINDOW_MS = 60_000;
const RENDER_RATE_MAX_PER_IP = 60;

export { RenderBusyError, withRenderSlot };

const renderLru = new Map<string, { value: RenderedMapOutput; at: number }>();
let renderLruBytes = 0;
const renderInFlight = new Map<string, Promise<RenderedMapOutput>>();
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

/** Per-client sliding-window limiter for heavy `/api/map-render/*` endpoints. */
export function checkMapRenderRateLimit(headers: Headers): { ok: true } | { ok: false; retryAfterSec: number } {
  const key = resolveRateLimitIdentifier(headers, null);
  const now = Date.now();
  const bucket = rateBuckets.get(key);
  if (!bucket || now >= bucket.resetAt) {
    if (rateBuckets.size > 2000) rateBuckets.clear();
    rateBuckets.set(key, { count: 1, resetAt: now + RENDER_RATE_WINDOW_MS });
    return { ok: true };
  }
  if (bucket.count >= RENDER_RATE_MAX_PER_IP) {
    return { ok: false, retryAfterSec: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)) };
  }
  bucket.count += 1;
  return { ok: true };
}

/** RFC 9110 If-None-Match matcher (handles `*`, weak `W/` tags, and comma-separated lists). */
export function matchesIfNoneMatch(header: string | null, etag: string): boolean {
  if (!header) return false;
  const trimmed = header.trim();
  if (trimmed === "*") return true;
  const norm = (tag: string) => tag.trim().replace(/^W\//i, "");
  const target = norm(etag);
  return trimmed.split(",").some((part) => norm(part) === target);
}

/** Deterministic ETag computed from realm mapVersion and normalized render parameters BEFORE querying geometries. */
export function computeRenderEtag(
  realmId: string,
  mapVersion: number,
  params: Record<string, unknown>
): string {
  const hash = createHash("sha1")
    .update(JSON.stringify({ v: mapVersion, ...params }))
    .digest("hex")
    .slice(0, 12);
  return `"render-${realmId}-v${mapVersion}-${hash}"`;
}

function lruGet(key: string): RenderedMapOutput | undefined {
  const hit = renderLru.get(key);
  if (!hit) return undefined;
  if (Date.now() - hit.at >= RENDER_CACHE_TTL_MS) {
    lruDelete(key);
    return undefined;
  }
  renderLru.delete(key);
  renderLru.set(key, hit);
  return hit.value;
}

function lruDelete(key: string): void {
  const old = renderLru.get(key);
  if (!old) return;
  renderLru.delete(key);
  renderLruBytes -= old.value.body.length;
}

function lruSet(key: string, value: RenderedMapOutput): void {
  lruDelete(key);
  // ponytail: a single output over the byte cap is served but never kept.
  if (value.body.length > RENDER_CACHE_MAX_BYTES) return;
  renderLru.set(key, { value, at: Date.now() });
  renderLruBytes += value.body.length;
  while (renderLru.size > RENDER_CACHE_MAX || renderLruBytes > RENDER_CACHE_MAX_BYTES) {
    const oldest = renderLru.keys().next().value;
    if (oldest === undefined) break;
    lruDelete(oldest);
  }
}

/** Empties the render output cache and the loaded-scene cache (tests, and after bulk map imports). */
export function clearRenderCaches(realmId?: string | null): void {
  if (!realmId) {
    renderLru.clear();
    renderLruBytes = 0;
    layerSceneCache.clear();
    placeSceneCache.clear();
    return;
  }
  const needle = `render-${realmId}-`;
  for (const key of renderLru.keys()) {
    if (key.includes(needle)) lruDelete(key);
  }
  layerSceneCache.clear();
  placeSceneCache.clear();
}

if (typeof onMapInvalidated === "function") {
  onMapInvalidated((realmId) => clearRenderCaches(realmId));
}

/**
 * Deduplicates inflight renders and caches public renders in a process LRU keyed by ETag (bounded by entries and bytes).
 * Renders run under the global concurrency limit and reject with `RenderBusyError` when its queue is full.
 */
export async function cachedRender(
  cacheKey: string,
  cacheable: boolean,
  produce: () => Promise<RenderedMapOutput>
): Promise<RenderedMapOutput> {
  if (cacheable) {
    const hit = lruGet(cacheKey);
    if (hit) return hit;
  }
  const pending = renderInFlight.get(cacheKey);
  if (pending) return pending;
  // Only the actual render waits for a slot, so cache hits and deduped callers never queue.
  const job = withRenderSlot(produce)
    .then((out) => {
      if (cacheable) lruSet(cacheKey, out);
      return out;
    })
    .finally(() => {
      renderInFlight.delete(cacheKey);
    });
  renderInFlight.set(cacheKey, job);
  return job;
}

export interface RenderRealmOptions {
  template?: ExportTemplateId;
  styleId?: string | null;
  format?: ExportFormat;
  dpi?: ExportDpi;
  bbox?: [number, number, number, number] | null;
  title?: string;
  subtitle?: string;
  attribution?: string | null;
  showTitle?: boolean;
  showLegend?: boolean;
  showScaleBar?: boolean;
  showCompass?: boolean;
  showInset?: boolean;
  highlightFeatureId?: string | null;
  highlightFeatureIds?: readonly string[] | null;
  locatorMode?: boolean;
  focusCountryId?: string | null;
}

export interface RenderedMapOutput {
  body: Buffer;
  contentType: string;
  extension: ExportFormat;
  etag: string;
}

const VALID_GEOM_TYPES = new Set([
  "Point",
  "MultiPoint",
  "LineString",
  "MultiLineString",
  "Polygon",
  "MultiPolygon",
]);

function asGeometry(raw: Prisma.JsonValue | null | undefined): Geometry | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const g = raw as { type?: unknown; coordinates?: unknown };
  if (typeof g.type !== "string" || !VALID_GEOM_TYPES.has(g.type)) return null;
  if (!Array.isArray(g.coordinates) || g.coordinates.length === 0) return null;
  return raw as unknown as Geometry;
}

const asPointCoords = parseCentroidCoords;

/**
 * Wraps a JPEG byte buffer into a clean, standards-compliant single-page PDF 1.4 document
 * at exact print physical dimensions (widthPt x heightPt in 1/72" points).
 */
export function encodeJpegAsPdf(
  jpeg: Buffer,
  imgWidthPx: number,
  imgHeightPx: number,
  pageWidthPt: number,
  pageHeightPt: number
): Buffer {
  const parts: Buffer[] = [];
  const offsets: number[] = [];
  let cursor = 0;

  const push = (chunk: string | Buffer) => {
    const buf = typeof chunk === "string" ? Buffer.from(chunk, "latin1") : chunk;
    parts.push(buf);
    cursor += buf.length;
  };

  push("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");

  const obj = (id: number, body: string | Buffer[]) => {
    offsets[id] = cursor;
    push(`${id} 0 obj\n`);
    if (typeof body === "string") push(body);
    else for (const b of body) push(b);
    push("\nendobj\n");
  };

  obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  obj(2, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
  obj(
    3,
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidthPt} ${pageHeightPt}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`
  );
  obj(4, [
    Buffer.from(
      `<< /Type /XObject /Subtype /Image /Width ${imgWidthPx} /Height ${imgHeightPx} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`,
      "latin1"
    ),
    jpeg,
    Buffer.from("\nendstream", "latin1"),
  ]);
  const contentStream = `q\n${pageWidthPt} 0 0 ${pageHeightPt} 0 0 cm\n/Im0 Do\nQ`;
  obj(5, `<< /Length ${contentStream.length} >>\nstream\n${contentStream}\nendstream`);

  const xrefOffset = cursor;
  push(`xref\n0 6\n0000000000 65535 f \n`);
  for (let i = 1; i <= 5; i++) {
    push(`${String(offsets[i]!).padStart(10, "0")} 00000 n \n`);
  }
  push(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);
  return Buffer.concat(parts);
}

/** Converts an SVG document into SVG, PNG, or print-ready PDF bytes. */
export async function encodeSvgOutput(
  svg: string,
  format: ExportFormat,
  template: ExportTemplateId,
  dpi: ExportDpi
): Promise<{ body: Buffer; contentType: string }> {
  if (format === "svg") {
    return { body: Buffer.from(svg, "utf8"), contentType: "image/svg+xml; charset=utf-8" };
  }
  const spec = EXPORT_TEMPLATE_SPECS[template];
  const scale = dpi / 96;
  const maxScale = Math.min(scale, MAX_RENDER_PX / Math.max(spec.width, spec.height));
  const targetW = Math.max(160, Math.round(spec.width * maxScale));
  const targetH = Math.max(120, Math.round(spec.height * maxScale));
  const density = Math.max(72, Math.min(300, Math.round(96 * maxScale)));

  const pipeline = sharp(Buffer.from(svg, "utf8"), { density }).resize(targetW, targetH, {
    fit: "fill",
  });

  if (format === "png") {
    const body = await pipeline.png({ compressionLevel: 6 }).toBuffer();
    return { body, contentType: "image/png" };
  }

  const jpeg = await pipeline.flatten({ background: "#f8fafc" }).jpeg({ quality: 92 }).toBuffer();
  const pdf = encodeJpegAsPdf(jpeg, targetW, targetH, spec.pdfWidthPt, spec.pdfHeightPt);
  return { body: pdf, contentType: "application/pdf" };
}

const SCENE_LAYER_TYPES = ["background", "political", "altitudes", "climate", "icecaps", "rivers", "lakes"];

type BBox4 = [number, number, number, number];

function isNarrowBBox(bbox: BBox4 | null | undefined): bbox is BBox4 {
  if (!bbox) return false;
  return bbox[2] - bbox[0] < 300 || bbox[3] - bbox[1] < 140;
}

function geometryIntersectsBBox(geom: Geometry, [w, s, e, n]: BBox4): boolean {
  try {
    const b = turfBBox({ type: "Feature", properties: {}, geometry: geom });
    return b[2] >= w && b[0] <= e && b[3] >= s && b[1] <= n;
  } catch {
    return true;
  }
}

interface PostgisLayerRow {
  layerType: string;
  featureId: string;
  displayName: string | null;
  countryId: string | null;
  centroid: Prisma.JsonValue | null;
  properties: Prisma.JsonValue;
  geometry: Prisma.JsonValue;
}

/**
 * Loads layers intersecting a narrow viewport bbox using PostGIS spatial indexing and
 * resolution-appropriate topology-preserving simplification, returning null to fall back
 * to the cached realm query when PostGIS isn't available (e.g., mocked DB or unpopulated geom_postgis).
 */
async function tryLoadBBoxLayersPostgis(
  db: PrismaClient,
  realmId: string,
  layerTypes: string[],
  bbox: BBox4,
  template: ExportTemplateId
): Promise<PostgisLayerRow[] | null> {
  if (typeof db.$queryRaw !== "function" || layerTypes.length === 0) return null;
  const spec = EXPORT_TEMPLATE_SPECS[template];
  const spanDeg = Math.max(0.01, bbox[2] - bbox[0], bbox[3] - bbox[1]);
  // ~0.75px simplification tolerance in degrees: keeps crisp edges at target print size while dropping micro-vertices.
  const tolerance = Math.min(0.08, Math.max(0.0005, (spanDeg / Math.max(spec.width, spec.height)) * 0.75));
  const padX = Math.max(0.5, (bbox[2] - bbox[0]) * 0.12);
  const padY = Math.max(0.5, (bbox[3] - bbox[1]) * 0.12);
  const minX = Math.max(-180, bbox[0] - padX);
  const minY = Math.max(-85, bbox[1] - padY);
  const maxX = Math.min(180, bbox[2] + padX);
  const maxY = Math.min(85, bbox[3] + padY);

  try {
    const rows = await db.$queryRaw<
      Array<{
        layer_type: string;
        feature_id: string;
        display_name: string | null;
        country_id: string | null;
        centroid: Prisma.JsonValue | null;
        properties: Prisma.JsonValue;
        geom_json: string | null;
        geometry: Prisma.JsonValue;
      }>
    >`
      SELECT
        "layerType" AS layer_type,
        "featureId" AS feature_id,
        "displayName" AS display_name,
        "countryId" AS country_id,
        centroid,
        properties,
        CASE
          WHEN geom_postgis IS NOT NULL AND ST_XMax(geom_postgis) - ST_XMin(geom_postgis) <= 180
            THEN ST_AsGeoJSON(ST_SimplifyPreserveTopology(geom_postgis, ${tolerance}), 5)
          ELSE NULL
        END AS geom_json,
        CASE
          WHEN geom_postgis IS NULL OR ST_XMax(geom_postgis) - ST_XMin(geom_postgis) > 180
            THEN geometry
          ELSE NULL
        END AS geometry
      FROM map_layers
      WHERE "worldId" = ${realmId}
        AND "isActive" = true
        AND "layerType" = ANY(${layerTypes}::text[])
        AND (
          geom_postgis IS NULL
          OR ST_XMax(geom_postgis) - ST_XMin(geom_postgis) > 180
          OR ST_Intersects(geom_postgis, ST_MakeEnvelope(${minX}, ${minY}, ${maxX}, ${maxY}, 4326))
        )
      ORDER BY "layerType" ASC, "featureId" ASC
      LIMIT 50000
    `;
    if (!Array.isArray(rows)) return null;
    return rows.map((r) => ({
      layerType: r.layer_type,
      featureId: r.feature_id,
      displayName: r.display_name,
      countryId: r.country_id,
      centroid: r.centroid,
      properties: r.properties,
      geometry: r.geom_json ? (JSON.parse(r.geom_json) as Prisma.JsonValue) : r.geometry,
    }));
  } catch {
    return null;
  }
}

function loadSceneLayers(db: PrismaClient, realmId: string) {
  return Promise.all([
    db.mapLayer.findMany({
      where: { realmId, isActive: true, layerType: { in: SCENE_LAYER_TYPES } },
      orderBy: [{ layerType: "asc" }, { featureId: "asc" }],
      take: 50_000,
      select: {
        layerType: true,
        featureId: true,
        displayName: true,
        countryId: true,
        centroid: true,
        properties: true,
        geometry: true,
      },
    }),
    db.mapLabel.findMany({
      where: { realmId, countryId: null, status: "approved" },
      take: 100,
      select: { text: true, coordinates: true, fontSize: true },
    }),
  ]).then(([layers, labels]) => ({ layers, labels }));
}

async function loadScenePlaces(
  db: PrismaClient,
  realmId: string,
  focusCountryId: string | null
) {
  // Draft realms hold no Country rows; resolve their source realm so draft previews still show subdivisions & cities.
  const placeRealmId = await resolveSourceRealmIdForDraft(db, realmId);
  const where = focusCountryId
    ? { countryId: focusCountryId, status: "approved" }
    : { country: { realmId: placeRealmId }, status: "approved" };
  const [subs, cities] = await Promise.all([
    db.subdivision.findMany({
      where,
      orderBy: { id: "asc" },
      take: 5000,
      select: { name: true, color: true, geometry: true },
    }),
    db.city.findMany({
      where,
      orderBy: [{ isNationalCapital: "desc" }, { population: "desc" }, { id: "asc" }],
      take: 80,
      select: { name: true, coordinates: true, isNationalCapital: true },
    }),
  ]);
  return { subs, cities };
}

type SceneLayers = Awaited<ReturnType<typeof loadSceneLayers>>;
type ScenePlaces = Awaited<ReturnType<typeof loadScenePlaces>>;

// ponytail: at most 4 realm-wide layer loads (and 6 place loads) stay in memory for 60 s each.
const layerSceneCache = new PromiseCache<SceneLayers>(4, 60_000);
const placeSceneCache = new PromiseCache<ScenePlaces>(6, 60_000);

const clampText = <T extends string | null | undefined>(value: T): T =>
  typeof value === "string" ? (value.slice(0, MAX_RENDER_TEXT_CHARS) as T) : value;

/** Loads the live map scene for `realmId` and renders SVG, PNG, or PDF. */
export async function renderRealmMap(
  db: PrismaClient,
  realmId: string,
  options: RenderRealmOptions = {}
): Promise<RenderedMapOutput> {
  const template: ExportTemplateId = options.template ?? "poster";
  const format: ExportFormat = options.format ?? "png";
  const dpi: ExportDpi = options.dpi ?? 150;

  const realm = await db.realm.findUnique({
    where: { id: realmId },
    select: { name: true, settings: true, mapVersion: true },
  });
  const clamped: RenderRealmOptions = {
    ...options,
    title: clampText(options.title),
    subtitle: clampText(options.subtitle),
    attribution: clampText(options.attribution),
  };

  const settings = parseRealmMapSettings(realm?.settings);
  const style = pickRealmStyle(settings.savedStyles, clamped.styleId, settings.defaultStyleId);
  const neededLayerTypes = new Set<string>(["background", "political"]);
  for (const t of style.layers) {
    if (t === "altitudes" || t === "climate" || t === "icecaps" || t === "rivers" || t === "lakes") {
      neededLayerTypes.add(t);
    }
  }
  const needsLabels =
    (style.layers.includes("labels") || style.layers.includes("country_labels")) &&
    !clamped.locatorMode;
  const needsSubs = style.layers.includes("subdivisions") || template === "detail";
  const needsCities = (style.layers.includes("cities") || template === "detail") && !clamped.locatorMode;

  // The heavy DB reads depend only on (realm, mapVersion), never on output options, so variants and the
  // per-nation locator maps share one load. A focused country's places are small and read directly.
  const sceneKey = `${realmId}:${realm?.mapVersion ?? 0}`;
  const focus = clamped.focusCountryId ?? null;
  const needsPlaces = needsSubs || needsCities;
  const narrowBBox = isNarrowBBox(clamped.bbox) ? clamped.bbox : null;
  const postgisLayers = narrowBBox
    ? await tryLoadBBoxLayersPostgis(db, realmId, [...neededLayerTypes], narrowBBox, template)
    : null;

  const [sceneLayers, scenePlaces] = await Promise.all([
    postgisLayers
      ? (needsLabels
          ? db.mapLabel
              .findMany({
                where: { realmId, countryId: null, status: "approved" },
                take: 100,
                select: { text: true, coordinates: true, fontSize: true },
              })
              .then((labels) => ({ layers: postgisLayers, labels }))
          : Promise.resolve({ layers: postgisLayers, labels: [] }))
      : layerSceneCache.get(sceneKey, () => loadSceneLayers(db, realmId)),
    needsPlaces
      ? placeSceneCache.get(`${sceneKey}:${focus ?? "*"}`, () => loadScenePlaces(db, realmId, focus))
      : Promise.resolve<ScenePlaces>({ subs: [], cities: [] }),
  ]);
  const rawLayers = sceneLayers.layers.filter((l) => neededLayerTypes.has(l.layerType));
  const rawLabels = needsLabels ? sceneLayers.labels : [];
  const rawSubs = needsSubs ? scenePlaces.subs : [];
  const rawCities = needsCities ? scenePlaces.cities : [];

  const nationLabels: RenderLabelFeature[] = [];
  const layers: RenderLayerFeature[] = rawLayers.flatMap((row) => {
    const geometry = asGeometry(row.geometry);
    if (!geometry) return [];
    if (narrowBBox && !postgisLayers && !geometryIntersectsBBox(geometry, narrowBBox)) {
      return [];
    }
    const props = (row.properties && typeof row.properties === "object" && !Array.isArray(row.properties)
      ? row.properties
      : {}) as Record<string, unknown>;
    const fill =
      row.layerType === "political"
        ? getColorForFeature(row.featureId, props)
        : typeof props.fill === "string"
          ? props.fill
          : null;
    if (needsLabels && row.layerType === "political" && row.displayName) {
      const c = asPointCoords(row.centroid);
      if (c) {
        nationLabels.push({
          text: row.displayName,
          coordinates: c,
          fontSize: 11,
          isRealmLabel: false,
        });
      }
    }
    return [
      {
        layerType: row.layerType,
        featureId: row.featureId,
        displayName: row.displayName,
        countryId: row.countryId,
        fill,
        geometry,
      },
    ];
  });

  const subdivisions = rawSubs.flatMap((s) => {
    const geometry = asGeometry(s.geometry);
    if (!geometry) return [];
    if (narrowBBox && !geometryIntersectsBBox(geometry, narrowBBox)) return [];
    return [{ name: s.name, fill: s.color, geometry }];
  });

  const cities: RenderCityFeature[] = rawCities.flatMap((c) => {
    const coordinates = asPointCoords(c.coordinates);
    return coordinates ? [{ name: c.name, coordinates, isNationalCapital: c.isNationalCapital }] : [];
  });

  const labels: RenderLabelFeature[] = [
    ...nationLabels,
    ...rawLabels.flatMap((lb) => {
      const coordinates = asPointCoords(lb.coordinates);
      return coordinates ? [{ text: lb.text, coordinates, fontSize: lb.fontSize, isRealmLabel: true }] : [];
    }),
  ];

  const scene: MapRenderScene = {
    realmName: realm?.name ?? "World Map",
    radiusKm: settings.radiusKm ?? EARTH_RADIUS_KM,
    layers,
    subdivisions,
    cities,
    labels,
  };

  const svg = composeMapSvg(scene, {
    template,
    style,
    bbox: clamped.bbox,
    highlightFeatureId: clamped.highlightFeatureId,
    highlightFeatureIds: clamped.highlightFeatureIds,
    locatorMode: clamped.locatorMode,
    title: clamped.title,
    subtitle: clamped.subtitle,
    attribution: clamped.attribution !== undefined ? clamped.attribution : settings.attribution,
    showTitle: clamped.showTitle,
    showLegend: clamped.showLegend,
    showScaleBar: clamped.showScaleBar,
    showCompass: clamped.showCompass,
    showInset: clamped.showInset,
  });

  const encoded = await encodeSvgOutput(svg, format, template, dpi);
  const etag = computeRenderEtag(realmId, realm?.mapVersion ?? 0, {
    style: style.id,
    options: clamped,
  });

  return {
    body: encoded.body,
    contentType: encoded.contentType,
    extension: format,
    etag,
  };
}

/**
 * Renders the automatic always-current Locator or Detail map for a nation (resolved by country id, slug, or featureId).
 */
export async function renderNationAutoMap(
  db: PrismaClient,
  realmId: string,
  nationRef: string,
  kind: "locator" | "detail",
  options: { format?: "png" | "svg"; styleId?: string | null } = {}
): Promise<RenderedMapOutput | null> {
  const country = await db.country.findFirst({
    where: { realmId, OR: [{ id: nationRef }, { slug: nationRef }] },
    select: { id: true, name: true },
  });

  const targetLayers = await db.mapLayer.findMany({
    where: {
      realmId,
      layerType: "political",
      isActive: true,
      ...(country ? { countryId: country.id } : { featureId: nationRef }),
    },
    orderBy: { featureId: "asc" },
    select: {
      featureId: true,
      displayName: true,
      countryId: true,
      ...(kind === "detail" ? { geometry: true } : {}),
    },
  });
  if (targetLayers.length === 0) return null;

  const primary = targetLayers[0]!;
  const highlightFeatureIds = targetLayers.map((l) => l.featureId);
  const geoms =
    kind === "detail"
      ? targetLayers
          .map((l) => asGeometry((l as { geometry?: Prisma.JsonValue }).geometry))
          .filter((g): g is Geometry => g !== null)
      : [];

  let detailBBox: [number, number, number, number] | null = null;
  if (kind === "detail" && geoms.length > 0) {
    try {
      const b = turfBBox({
        type: "FeatureCollection",
        features: geoms.map((geometry) => ({ type: "Feature" as const, properties: {}, geometry })),
      });
      if (b.every(Number.isFinite) && b[2] > b[0] && b[3] > b[1]) {
        detailBBox = [b[0], b[1], b[2], b[3]];
      }
    } catch {
      detailBBox = null;
    }
  }

  return renderRealmMap(db, realmId, {
    template: kind,
    format: options.format ?? "png",
    dpi: 150,
    styleId: options.styleId,
    bbox: detailBBox,
    highlightFeatureId: primary.featureId,
    highlightFeatureIds,
    locatorMode: kind === "locator",
    focusCountryId: primary.countryId ?? country?.id ?? null,
    title: kind === "detail" ? (country?.name ?? primary.displayName ?? primary.featureId) : undefined,
  });
}
