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
import { getColorForFeature } from "./layer-loader";
import {
  composeMapSvg,
  type MapRenderScene,
  type RenderCityFeature,
  type RenderLabelFeature,
  type RenderLayerFeature,
} from "./map-render-svg";

const MAX_RENDER_PX = 4800;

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
  locatorMode?: boolean;
  focusCountryId?: string | null;
}

export interface RenderedMapOutput {
  body: Buffer;
  contentType: string;
  extension: ExportFormat;
  etag: string;
}

function asGeometry(raw: Prisma.JsonValue | null | undefined): Geometry | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const g = raw as { type?: unknown };
  return typeof g.type === "string" ? (raw as unknown as Geometry) : null;
}

function asPointCoords(raw: Prisma.JsonValue | null | undefined): [number, number] | null {
  if (!Array.isArray(raw) || raw.length < 2) return null;
  const lng = Number(raw[0]);
  const lat = Number(raw[1]);
  return Number.isFinite(lng) && Number.isFinite(lat) ? [lng, lat] : null;
}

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

/** Loads the live map scene for `realmId` and renders SVG, PNG, or PDF. */
export async function renderRealmMap(
  db: PrismaClient,
  realmId: string,
  options: RenderRealmOptions = {}
): Promise<RenderedMapOutput> {
  const template: ExportTemplateId = options.template ?? "poster";
  const format: ExportFormat = options.format ?? "png";
  const dpi: ExportDpi = options.dpi ?? 150;

  const [realm, rawLayers, rawLabels] = await Promise.all([
    db.realm.findUnique({
      where: { id: realmId },
      select: { name: true, settings: true, mapVersion: true },
    }),
    db.mapLayer.findMany({
      where: { realmId, isActive: true },
      orderBy: [{ layerType: "asc" }, { featureId: "asc" }],
      select: {
        layerType: true,
        featureId: true,
        displayName: true,
        countryId: true,
        properties: true,
        geometry: true,
      },
    }),
    db.mapLabel.findMany({
      where: { realmId, countryId: null, status: "approved" },
      take: 100,
      select: { text: true, coordinates: true, fontSize: true },
    }),
  ]);

  const settings = parseRealmMapSettings(realm?.settings);
  const style = pickRealmStyle(settings.savedStyles, options.styleId, settings.defaultStyleId);
  const needsSubs = style.layers.includes("subdivisions") || template === "detail";
  const needsCities = (style.layers.includes("cities") || template === "detail") && !options.locatorMode;

  const [rawSubs, rawCities] = await Promise.all([
    needsSubs
      ? db.subdivision.findMany({
          where: options.focusCountryId
            ? { countryId: options.focusCountryId, status: "approved" }
            : { country: { realmId }, status: "approved" },
          take: 1500,
          select: { name: true, color: true, geometry: true },
        })
      : Promise.resolve([]),
    needsCities
      ? db.city.findMany({
          where: options.focusCountryId
            ? { countryId: options.focusCountryId, status: "approved" }
            : { country: { realmId }, status: "approved" },
          orderBy: [{ isNationalCapital: "desc" }, { population: "desc" }],
          take: 80,
          select: { name: true, coordinates: true, isNationalCapital: true },
        })
      : Promise.resolve([]),
  ]);

  const layers: RenderLayerFeature[] = rawLayers.flatMap((row) => {
    const geometry = asGeometry(row.geometry);
    if (!geometry) return [];
    const props = (row.properties && typeof row.properties === "object" && !Array.isArray(row.properties)
      ? row.properties
      : {}) as Record<string, unknown>;
    const fill =
      typeof props.fill === "string"
        ? props.fill
        : row.layerType === "political"
          ? getColorForFeature(row.featureId, props)
          : null;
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
    return geometry ? [{ name: s.name, fill: s.color, geometry }] : [];
  });

  const cities: RenderCityFeature[] = rawCities.flatMap((c) => {
    const coordinates = asPointCoords(c.coordinates);
    return coordinates ? [{ name: c.name, coordinates, isNationalCapital: c.isNationalCapital }] : [];
  });

  const labels: RenderLabelFeature[] = rawLabels.flatMap((lb) => {
    const coordinates = asPointCoords(lb.coordinates);
    return coordinates ? [{ text: lb.text, coordinates, fontSize: lb.fontSize, isRealmLabel: true }] : [];
  });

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
    bbox: options.bbox,
    highlightFeatureId: options.highlightFeatureId,
    locatorMode: options.locatorMode,
    title: options.title,
    subtitle: options.subtitle,
    attribution: options.attribution !== undefined ? options.attribution : settings.attribution,
    showTitle: options.showTitle,
    showLegend: options.showLegend,
    showScaleBar: options.showScaleBar,
    showCompass: options.showCompass,
    showInset: options.showInset,
  });

  const encoded = await encodeSvgOutput(svg, format, template, dpi);
  const hash = createHash("sha1")
    .update(JSON.stringify({ v: realm?.mapVersion ?? 0, style: style.id, options }))
    .digest("hex")
    .slice(0, 12);

  return {
    body: encoded.body,
    contentType: encoded.contentType,
    extension: format,
    etag: `"render-${realmId}-v${realm?.mapVersion ?? 0}-${hash}"`,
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

  const targetLayer = await db.mapLayer.findFirst({
    where: {
      realmId,
      layerType: "political",
      isActive: true,
      ...(country ? { countryId: country.id } : { featureId: nationRef }),
    },
    select: { featureId: true, displayName: true, countryId: true, geometry: true },
  });
  if (!targetLayer) return null;

  const geom = asGeometry(targetLayer.geometry);
  let detailBBox: [number, number, number, number] | null = null;
  if (kind === "detail" && geom) {
    try {
      const b = turfBBox({ type: "Feature", properties: {}, geometry: geom });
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
    highlightFeatureId: targetLayer.featureId,
    locatorMode: kind === "locator",
    focusCountryId: targetLayer.countryId ?? country?.id ?? null,
    title: kind === "detail" ? (country?.name ?? targetLayer.displayName ?? targetLayer.featureId) : undefined,
  });
}
