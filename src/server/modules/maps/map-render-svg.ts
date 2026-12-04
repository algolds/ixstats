/**
 * Pure server-side SVG cartographic compositor for Batch 4 (Output).
 * Renders live realm geometry (layers, subdivisions, cities, labels) into print-ready vector SVG
 * with configurable templates, saved styles, title cartouche, legend, scale bar, compass rose and inset.
 */
import type { Geometry, Position } from "geojson";
import { bbox as turfBBox } from "@turf/bbox";
import { EARTH_RADIUS_KM } from "~/lib/maps/planet";
import {
  EXPORT_TEMPLATE_SPECS,
  type ExportTemplateId,
} from "~/lib/maps/export-templates";
import { svgFontFamily, type RealmMapStyle } from "~/lib/maps/realm-map-styles";

export interface RenderLayerFeature {
  layerType: string;
  featureId: string;
  displayName: string | null;
  countryId: string | null;
  fill: string | null;
  geometry: Geometry;
}

export interface RenderCityFeature {
  name: string;
  coordinates: [number, number];
  isNationalCapital: boolean;
}

export interface RenderLabelFeature {
  text: string;
  coordinates: [number, number];
  fontSize: number;
  isRealmLabel: boolean;
}

export interface MapRenderScene {
  realmName: string;
  radiusKm: number;
  layers: RenderLayerFeature[];
  subdivisions: Array<{ name: string; fill: string | null; geometry: Geometry }>;
  cities: RenderCityFeature[];
  labels: RenderLabelFeature[];
}

export interface MapComposeOptions {
  template: ExportTemplateId;
  style: RealmMapStyle;
  bbox?: [number, number, number, number] | null;
  /** When set, highlights this nation featureId (locator/detail auto maps) */
  highlightFeatureId?: string | null;
  /** When set, highlights every matching nation featureId (multi-shape/archipelago nations) */
  highlightFeatureIds?: readonly string[] | null;
  /** Locator mode dims all other nations so the highlighted nation pops cleanly */
  locatorMode?: boolean;
  title?: string;
  subtitle?: string;
  attribution?: string | null;
  showTitle?: boolean;
  showLegend?: boolean;
  showScaleBar?: boolean;
  showCompass?: boolean;
  showInset?: boolean;
}

type BBox = [number, number, number, number];

function esc(raw: string): string {
  return raw
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function computeSceneBBox(layers: readonly RenderLayerFeature[], fallback: BBox = [-180, -70, 180, 75]): BBox {
  const feats = layers
    .filter((l) => l.layerType === "political" || l.layerType === "background")
    .map((l) => ({ type: "Feature" as const, properties: {}, geometry: l.geometry }));
  if (feats.length === 0) return fallback;
  try {
    const b = turfBBox({ type: "FeatureCollection", features: feats });
    if (b.every(Number.isFinite) && b[2] > b[0] && b[3] > b[1]) {
      return [b[0], b[1], b[2], b[3]];
    }
  } catch {
    // Fallback to whole globe
  }
  return fallback;
}

function padBBox([w, s, e, n]: BBox, fraction = 0.06): BBox {
  const dx = Math.max(0.5, (e - w) * fraction);
  const dy = Math.max(0.5, (n - s) * fraction);
  return [
    Math.max(-180, w - dx),
    Math.max(-85, s - dy),
    Math.min(180, e + dx),
    Math.min(85, n + dy),
  ];
}

interface Projector {
  x: (lng: number) => number;
  y: (lat: number) => number;
  scalePxPerDeg: number;
  midLat: number;
}

function makeProjector(
  [w, s, e, n]: BBox,
  frame: { x: number; y: number; width: number; height: number }
): Projector {
  const spanX = Math.max(0.01, e - w);
  const spanY = Math.max(0.01, n - s);
  const scale = Math.min(frame.width / spanX, frame.height / spanY);
  const drawW = spanX * scale;
  const drawH = spanY * scale;
  const offsetX = frame.x + (frame.width - drawW) / 2;
  const offsetY = frame.y + (frame.height - drawH) / 2;
  return {
    x: (lng) => Math.round((offsetX + (lng - w) * scale) * 10) / 10,
    y: (lat) => Math.round((offsetY + (n - lat) * scale) * 10) / 10,
    scalePxPerDeg: scale,
    midLat: (s + n) / 2,
  };
}

function ringToPath(ring: readonly Position[], p: Projector, close: boolean): string {
  if (ring.length < 2) return "";
  const subpaths: Array<Array<[number, number]>> = [];
  let current: Array<[number, number]> = [];
  let prevLng: number | null = null;
  for (let i = 0; i < ring.length; i++) {
    const pt = ring[i]!;
    const lng = Number(pt[0]);
    const lat = Number(pt[1]);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    if (prevLng !== null && Math.abs(lng - prevLng) > 180 && current.length > 0) {
      subpaths.push(current);
      current = [];
    }
    current.push([lng, lat]);
    prevLng = lng;
  }
  if (current.length > 0) subpaths.push(current);
  if (subpaths.length === 0) return "";
  return subpaths
    .map((pts) => {
      if (pts.length < 2) return "";
      const seg = pts
        .map(([lng, lat], idx) => `${idx === 0 ? "M" : "L"}${p.x(lng)},${p.y(lat)}`)
        .join("");
      return close && pts.length >= 3 ? `${seg}Z` : seg;
    })
    .join("");
}

function geometryToPath(geom: Geometry, p: Projector): string {
  switch (geom.type) {
    case "Polygon":
      return geom.coordinates.map((r) => ringToPath(r, p, true)).join("");
    case "MultiPolygon":
      return geom.coordinates.flatMap((poly) => poly.map((r) => ringToPath(r, p, true))).join("");
    case "LineString":
      return ringToPath(geom.coordinates, p, false);
    case "MultiLineString":
      return geom.coordinates.map((l) => ringToPath(l, p, false)).join("");
    default:
      return "";
  }
}

function niceScaleKm(rawKm: number): number {
  if (rawKm <= 10) return 10;
  const mag = 10 ** Math.floor(Math.log10(rawKm));
  const norm = rawKm / mag;
  if (norm < 2) return mag;
  if (norm < 5) return 2 * mag;
  return 5 * mag;
}

function renderScaleBar(
  x: number,
  y: number,
  proj: Projector,
  radiusKm: number,
  font: string,
  ink: string
): string {
  const kmPerDeg = ((2 * Math.PI * radiusKm) / 360) * Math.max(0.25, Math.cos((proj.midLat * Math.PI) / 180));
  const targetPx = 150;
  const rawKm = (targetPx / proj.scalePxPerDeg) * kmPerDeg;
  const km = niceScaleKm(rawKm);
  const barPx = Math.max(40, Math.min(220, Math.round((km / kmPerDeg) * proj.scalePxPerDeg)));
  const safeInk = esc(ink);
  const safeFont = esc(font);
  return [
    `<g transform="translate(${x},${y})">`,
    `<rect x="-8" y="-22" width="${barPx + 24}" height="34" rx="4" fill="#ffffff" fill-opacity="0.86" stroke="${safeInk}" stroke-opacity="0.25"/>`,
    `<rect x="0" y="-4" width="${Math.round(barPx / 2)}" height="6" fill="${safeInk}"/>`,
    `<rect x="${Math.round(barPx / 2)}" y="-4" width="${Math.ceil(barPx / 2)}" height="6" fill="#ffffff" stroke="${safeInk}" stroke-width="1"/>`,
    `<text x="0" y="-8" font-family="${safeFont}" font-size="11" fill="${safeInk}">0</text>`,
    `<text x="${barPx}" y="-8" text-anchor="end" font-family="${safeFont}" font-size="11" fill="${safeInk}">${km.toLocaleString()} km</text>`,
    `</g>`,
  ].join("");
}

function renderCompass(cx: number, cy: number, font: string, ink: string): string {
  const safeInk = esc(ink);
  const safeFont = esc(font);
  return [
    `<g transform="translate(${cx},${cy})">`,
    `<circle r="24" fill="#ffffff" fill-opacity="0.86" stroke="${safeInk}" stroke-opacity="0.3"/>`,
    `<polygon points="0,-16 5,0 0,-3 -5,0" fill="${safeInk}"/>`,
    `<polygon points="0,16 5,0 0,3 -5,0" fill="#ffffff" stroke="${safeInk}" stroke-width="1"/>`,
    `<text x="0" y="-17" text-anchor="middle" font-family="${safeFont}" font-size="9" font-weight="700" fill="${safeInk}">N</text>`,
    `</g>`,
  ].join("");
}

function renderLegend(
  x: number,
  y: number,
  items: ReadonlyArray<{ label: string; fill: string }>,
  font: string,
  ink: string
): string {
  if (items.length === 0) return "";
  const safeInk = esc(ink);
  const safeFont = esc(font);
  const shown = items.slice(0, 10);
  const rowH = 18;
  const h = 28 + shown.length * rowH;
  const rows = shown
    .map(
      (item, idx) =>
        `<rect x="10" y="${26 + idx * rowH}" width="12" height="12" rx="2" fill="${esc(item.fill)}" stroke="${safeInk}" stroke-opacity="0.3"/>` +
        `<text x="28" y="${36 + idx * rowH}" font-family="${safeFont}" font-size="11" fill="${safeInk}">${esc(item.label.slice(0, 22))}</text>`
    )
    .join("");
  return [
    `<g transform="translate(${x},${y})">`,
    `<rect width="176" height="${h}" rx="6" fill="#ffffff" fill-opacity="0.9" stroke="${safeInk}" stroke-opacity="0.25"/>`,
    `<text x="10" y="17" font-family="${safeFont}" font-size="11" font-weight="700" fill="${safeInk}">Legend</text>`,
    rows,
    `</g>`,
  ].join("");
}

function renderInset(
  x: number,
  y: number,
  w: number,
  h: number,
  realmBBox: BBox,
  viewBBox: BBox,
  landLayers: readonly RenderLayerFeature[],
  style: RealmMapStyle
): string {
  const insetProj = makeProjector(realmBBox, { x: 4, y: 4, width: w - 8, height: h - 8 });
  const landPaths = landLayers
    .map((l) => {
      const d = geometryToPath(l.geometry, insetProj);
      return d ? `<path d="${d}" fill="${esc(style.palette.land)}" stroke="${esc(style.palette.border)}" stroke-width="0.4"/>` : "";
    })
    .join("");
  const bx = insetProj.x(viewBBox[0]);
  const by = insetProj.y(viewBBox[3]);
  const bw = Math.max(6, insetProj.x(viewBBox[2]) - bx);
  const bh = Math.max(6, insetProj.y(viewBBox[1]) - by);
  return [
    `<g transform="translate(${x},${y})">`,
    `<rect width="${w}" height="${h}" rx="5" fill="${esc(style.palette.ocean)}" stroke="${esc(style.palette.border)}" stroke-width="1"/>`,
    landPaths,
    `<rect x="${bx}" y="${by}" width="${bw}" height="${bh}" fill="${esc(style.palette.highlightColor)}" fill-opacity="0.22" stroke="${esc(style.palette.highlightColor)}" stroke-width="1.5"/>`,
    `</g>`,
  ].join("");
}

function renderGraticule(
  viewBBox: BBox,
  frame: { x: number; y: number; width: number; height: number },
  proj: Projector,
  ink: string
): string[] {
  const out: string[] = [];
  const step = viewBBox[2] - viewBBox[0] > 90 ? 30 : 10;
  for (let lon = Math.ceil(viewBBox[0] / step) * step; lon <= viewBBox[2]; lon += step) {
    const gx = proj.x(lon);
    out.push(
      `<line x1="${gx}" y1="${frame.y}" x2="${gx}" y2="${frame.y + frame.height}" stroke="${esc(ink)}" stroke-opacity="0.12" stroke-width="0.75"/>`
    );
  }
  for (let lat = Math.ceil(viewBBox[1] / step) * step; lat <= viewBBox[3]; lat += step) {
    const gy = proj.y(lat);
    out.push(
      `<line x1="${frame.x}" y1="${gy}" x2="${frame.x + frame.width}" y2="${gy}" stroke="${esc(ink)}" stroke-opacity="0.12" stroke-width="0.75"/>`
    );
  }
  return out;
}

function renderPoliticalAndRegions(
  scene: MapRenderScene,
  political: readonly RenderLayerFeature[],
  layerSet: ReadonlySet<string>,
  options: MapComposeOptions,
  proj: Projector
): { chunks: string[]; legendItems: Array<{ label: string; fill: string }> } {
  const chunks: string[] = [];
  const legendItems: Array<{ label: string; fill: string }> = [];
  const { style } = options;

  const highlightSet = new Set<string>([
    ...(options.highlightFeatureId ? [options.highlightFeatureId] : []),
    ...(options.highlightFeatureIds ?? []),
  ]);

  if (layerSet.has("political") || options.locatorMode || highlightSet.size > 0) {
    for (const l of political) {
      const d = geometryToPath(l.geometry, proj);
      if (!d) continue;
      const isHighlight = highlightSet.has(l.featureId);
      const baseFill = l.fill ?? style.palette.defaultNationFill;
      const fill = options.locatorMode
        ? isHighlight
          ? style.palette.highlightColor
          : style.palette.land
        : baseFill;
      const strokeWidth = isHighlight ? style.palette.borderWidth * 1.8 : style.palette.borderWidth;
      const opacity = options.locatorMode ? (isHighlight ? 0.96 : 0.72) : 0.88;
      chunks.push(
        `<path d="${d}" fill="${esc(fill)}" fill-opacity="${opacity}" stroke="${esc(isHighlight ? style.palette.highlightColor : style.palette.border)}" stroke-width="${strokeWidth}"/>`
      );
      if (!options.locatorMode && l.displayName) {
        legendItems.push({ label: l.displayName, fill: baseFill });
      }
    }
  }

  if ((layerSet.has("subdivisions") || options.template === "detail") && scene.subdivisions.length > 0) {
    for (const sub of scene.subdivisions) {
      const d = geometryToPath(sub.geometry, proj);
      if (d) {
        chunks.push(
          `<path d="${d}" fill="${esc(sub.fill ?? "none")}" fill-opacity="${sub.fill ? 0.25 : 0}" stroke="${esc(style.palette.border)}" stroke-opacity="0.55" stroke-dasharray="3 2" stroke-width="0.9"/>`
        );
      }
    }
  }

  return { chunks, legendItems };
}

function renderWaterCitiesAndLabels(
  scene: MapRenderScene,
  layerSet: ReadonlySet<string>,
  options: MapComposeOptions,
  proj: Projector,
  font: string,
  ink: string
): string[] {
  const chunks: string[] = [];
  const { style } = options;

  if (layerSet.has("lakes")) {
    for (const l of scene.layers.filter((r) => r.layerType === "lakes")) {
      const d = geometryToPath(l.geometry, proj);
      if (d) {
        chunks.push(
          `<path d="${d}" fill="${esc(style.palette.ocean)}" stroke="${esc(style.palette.border)}" stroke-opacity="0.3" stroke-width="0.6"/>`
        );
      }
    }
  }
  if (layerSet.has("rivers")) {
    for (const l of scene.layers.filter((r) => r.layerType === "rivers")) {
      const d = geometryToPath(l.geometry, proj);
      if (d) {
        chunks.push(
          `<path d="${d}" fill="none" stroke="#3b82f6" stroke-opacity="0.72" stroke-width="1.2" stroke-linecap="round"/>`
        );
      }
    }
  }
  if ((layerSet.has("cities") || options.template === "detail") && !options.locatorMode) {
    for (const city of scene.cities.slice(0, 60)) {
      const cx = proj.x(city.coordinates[0]);
      const cy = proj.y(city.coordinates[1]);
      chunks.push(
        city.isNationalCapital
          ? `<circle cx="${cx}" cy="${cy}" r="4.5" fill="${esc(style.palette.highlightColor)}" stroke="#ffffff" stroke-width="1.5"/>`
          : `<circle cx="${cx}" cy="${cy}" r="2.6" fill="${esc(ink)}" stroke="#ffffff" stroke-width="1"/>`
      );
      chunks.push(
        `<text x="${cx + 6}" y="${cy + 3}" font-family="${esc(font)}" font-size="${city.isNationalCapital ? 12 : 10}" font-weight="${city.isNationalCapital ? 700 : 500}" fill="${esc(ink)}">${esc(city.name)}</text>`
      );
    }
  }
  if ((layerSet.has("labels") || layerSet.has("country_labels")) && !options.locatorMode) {
    for (const lb of scene.labels.slice(0, 120)) {
      const lx = proj.x(lb.coordinates[0]);
      const ly = proj.y(lb.coordinates[1]);
      chunks.push(
        `<text x="${lx}" y="${ly}" text-anchor="middle" font-family="${esc(font)}" font-size="${Math.max(9, Math.min(22, lb.fontSize))}" font-weight="${lb.isRealmLabel ? 400 : 600}" font-style="${lb.isRealmLabel ? "italic" : "normal"}" fill="${esc(ink)}" fill-opacity="0.88">${esc(lb.text)}</text>`
      );
    }
  }

  return chunks;
}

/** Composes a complete, self-contained print-quality SVG document from live realm data. */
export function composeMapSvg(scene: MapRenderScene, options: MapComposeOptions): string {
  const spec = EXPORT_TEMPLATE_SPECS[options.template];
  const { width, height } = spec;
  const showTitle = options.showTitle ?? spec.defaults.showTitle;
  const showLegend = options.showLegend ?? spec.defaults.showLegend;
  const showScaleBar = options.showScaleBar ?? spec.defaults.showScaleBar;
  const showCompass = options.showCompass ?? spec.defaults.showCompass;
  const showInset = options.showInset ?? spec.defaults.showInset;

  const style = options.style;
  const font = svgFontFamily(style.labelFont);
  const ink = style.palette.labelColor;
  const layerSet = new Set(style.layers);
  const pad = options.template === "locator" ? 8 : 24;
  const headerH = showTitle ? (options.template === "wiki-banner" ? 64 : 84) : 0;
  const footerH = options.attribution ? 24 : 0;

  const frame = {
    x: pad,
    y: pad + headerH,
    width: width - pad * 2,
    height: height - pad * 2 - headerH - footerH,
  };

  const realmBBox = padBBox(computeSceneBBox(scene.layers), 0.04);
  const viewBBox = options.bbox ? padBBox(options.bbox, 0.05) : realmBBox;
  const proj = makeProjector(viewBBox, frame);

  const chunks: string[] = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<defs><clipPath id="map-frame"><rect x="${frame.x}" y="${frame.y}" width="${frame.width}" height="${frame.height}" rx="4"/></clipPath></defs>`,
    `<rect width="${width}" height="${height}" fill="#f8fafc"/>`,
    `<rect x="${frame.x}" y="${frame.y}" width="${frame.width}" height="${frame.height}" rx="4" fill="${esc(style.palette.ocean)}"/>`,
    `<g clip-path="url(#map-frame)">`,
  ];

  if (style.showGrid) chunks.push(...renderGraticule(viewBBox, frame, proj, ink));

  const landLayers = scene.layers.filter((l) => l.layerType === "background");
  if (layerSet.has("background")) {
    for (const l of landLayers) {
      const d = geometryToPath(l.geometry, proj);
      if (d) {
        chunks.push(
          `<path d="${d}" fill="${esc(style.palette.land)}" stroke="${esc(style.palette.border)}" stroke-opacity="0.35" stroke-width="0.8"/>`
        );
      }
    }
  }
  for (const type of ["altitudes", "climate", "icecaps"] as const) {
    if (!layerSet.has(type)) continue;
    for (const l of scene.layers.filter((r) => r.layerType === type)) {
      const d = geometryToPath(l.geometry, proj);
      if (d) chunks.push(`<path d="${d}" fill="${esc(l.fill ?? style.palette.land)}" fill-opacity="0.82" stroke="none"/>`);
    }
  }

  const political = scene.layers.filter((l) => l.layerType === "political");
  const { chunks: polChunks, legendItems } = renderPoliticalAndRegions(
    scene,
    political,
    layerSet,
    options,
    proj
  );
  chunks.push(...polChunks);
  chunks.push(...renderWaterCitiesAndLabels(scene, layerSet, options, proj, font, ink));

  chunks.push(`</g>`);
  chunks.push(
    `<rect x="${frame.x}" y="${frame.y}" width="${frame.width}" height="${frame.height}" rx="4" fill="none" stroke="${esc(style.palette.border)}" stroke-width="1.5"/>`
  );

  if (showTitle) {
    const title = options.title?.trim() || scene.realmName;
    chunks.push(
      `<text x="${pad}" y="${pad + 32}" font-family="${esc(font)}" font-size="28" font-weight="700" fill="${esc(ink)}">${esc(title)}</text>`
    );
    if (options.subtitle?.trim()) {
      chunks.push(
        `<text x="${pad}" y="${pad + 54}" font-family="${esc(font)}" font-size="14" fill="${esc(ink)}" fill-opacity="0.72">${esc(options.subtitle.trim())}</text>`
      );
    }
  }

  if (showScaleBar) {
    chunks.push(renderScaleBar(frame.x + 20, frame.y + frame.height - 20, proj, scene.radiusKm || EARTH_RADIUS_KM, font, ink));
  }
  if (showCompass) chunks.push(renderCompass(frame.x + frame.width - 40, frame.y + 40, font, ink));
  if (showLegend && legendItems.length > 0) chunks.push(renderLegend(frame.x + 16, frame.y + 16, legendItems, font, ink));
  if (showInset) {
    const iw = Math.min(200, Math.round(frame.width * 0.22));
    const ih = Math.round(iw * 0.58);
    chunks.push(
      renderInset(
        frame.x + frame.width - iw - 16,
        frame.y + frame.height - ih - 16,
        iw,
        ih,
        realmBBox,
        viewBBox,
        landLayers.length > 0 ? landLayers : political,
        style
      )
    );
  }
  if (options.attribution) {
    chunks.push(
      `<text x="${width - pad}" y="${height - 8}" text-anchor="end" font-family="${esc(font)}" font-size="10" fill="${esc(ink)}" fill-opacity="0.65">${esc(options.attribution)}</text>`
    );
  }

  chunks.push(`</svg>`);
  return chunks.join("");
}
