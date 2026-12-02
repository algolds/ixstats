/**
 * Print-quality export templates & permanent URL builders for Batch 4 (Output).
 * Shared between the editor's Print Export / Embed UI and the server render endpoints.
 */

export const EXPORT_TEMPLATES = ["poster", "wiki-banner", "atlas-page", "locator", "detail"] as const;
export type ExportTemplateId = (typeof EXPORT_TEMPLATES)[number];

export const EXPORT_FORMATS = ["png", "svg", "pdf"] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export const EXPORT_DPIS = [72, 150, 300] as const;
export type ExportDpi = (typeof EXPORT_DPIS)[number];

export interface ExportTemplateSpec {
  id: ExportTemplateId;
  label: string;
  description: string;
  /** Logical SVG canvas width/height in base units (at 96 DPI equivalent) */
  width: number;
  height: number;
  /** Physical print dimensions in points (72 pt = 1 inch) for PDF output */
  pdfWidthPt: number;
  pdfHeightPt: number;
  defaults: {
    showTitle: boolean;
    showLegend: boolean;
    showScaleBar: boolean;
    showCompass: boolean;
    showInset: boolean;
  };
}

export const EXPORT_TEMPLATE_SPECS: Record<ExportTemplateId, ExportTemplateSpec> = {
  poster: {
    id: "poster",
    label: "Poster",
    description: "Large landscape wall map with header, legend, scale bar, compass and inset",
    width: 1600,
    height: 1100,
    pdfWidthPt: 1190, // ~A3/A2 landscape proportion
    pdfHeightPt: 818,
    defaults: { showTitle: true, showLegend: true, showScaleBar: true, showCompass: true, showInset: true },
  },
  "wiki-banner": {
    id: "wiki-banner",
    label: "Wiki banner",
    description: "Wide header banner for wiki articles and realm portals",
    width: 1600,
    height: 540,
    pdfWidthPt: 960,
    pdfHeightPt: 324,
    defaults: { showTitle: true, showLegend: false, showScaleBar: true, showCompass: false, showInset: false },
  },
  "atlas-page": {
    id: "atlas-page",
    label: "Atlas page",
    description: "Portrait reference plate with neatline frame, cartouche, legend and scale",
    width: 1200,
    height: 1550,
    pdfWidthPt: 595, // A4 portrait
    pdfHeightPt: 769,
    defaults: { showTitle: true, showLegend: true, showScaleBar: true, showCompass: true, showInset: true },
  },
  locator: {
    id: "locator",
    label: "Nation locator",
    description: "Realm overview highlighting a single nation",
    width: 640,
    height: 420,
    pdfWidthPt: 480,
    pdfHeightPt: 315,
    defaults: { showTitle: false, showLegend: false, showScaleBar: false, showCompass: false, showInset: false },
  },
  detail: {
    id: "detail",
    label: "Nation detail",
    description: "Zoomed territory map with regions, cities and capital",
    width: 900,
    height: 640,
    pdfWidthPt: 675,
    pdfHeightPt: 480,
    defaults: { showTitle: true, showLegend: false, showScaleBar: true, showCompass: true, showInset: true },
  },
};

export interface PermanentRenderUrlParams {
  realm: string;
  style?: string;
  template?: ExportTemplateId;
  format?: ExportFormat;
  dpi?: ExportDpi;
  bbox?: [number, number, number, number] | null;
  title?: string;
  subtitle?: string;
  attribution?: string;
  showTitle?: boolean;
  showLegend?: boolean;
  showScaleBar?: boolean;
  showCompass?: boolean;
  showInset?: boolean;
  download?: boolean;
}

/** Builds a permanent image/export URL served by `/api/map-render/[realm]` (always current). */
export function buildPermanentMapRenderUrl(params: PermanentRenderUrlParams): string {
  const sp = new URLSearchParams();
  if (params.style) sp.set("style", params.style);
  if (params.template) sp.set("template", params.template);
  if (params.format) sp.set("format", params.format);
  if (params.dpi) sp.set("dpi", String(params.dpi));
  if (params.bbox) sp.set("bbox", params.bbox.map((n) => Math.round(n * 1000) / 1000).join(","));
  if (params.title) sp.set("title", params.title);
  if (params.subtitle) sp.set("subtitle", params.subtitle);
  if (params.attribution) sp.set("attribution", params.attribution);
  if (params.showTitle !== undefined) sp.set("showTitle", params.showTitle ? "1" : "0");
  if (params.showLegend !== undefined) sp.set("legend", params.showLegend ? "1" : "0");
  if (params.showScaleBar !== undefined) sp.set("scale", params.showScaleBar ? "1" : "0");
  if (params.showCompass !== undefined) sp.set("compass", params.showCompass ? "1" : "0");
  if (params.showInset !== undefined) sp.set("inset", params.showInset ? "1" : "0");
  if (params.download) sp.set("download", "1");
  const qs = sp.toString();
  return `/api/map-render/${encodeURIComponent(params.realm)}${qs ? `?${qs}` : ""}`;
}

/** Builds the permanent auto-updating locator or detail map URL for a nation. */
export function buildNationMapRenderUrl(
  realm: string,
  nationIdOrSlug: string,
  kind: "locator" | "detail",
  options: { format?: "png" | "svg"; style?: string; version?: number } = {}
): string {
  const sp = new URLSearchParams({ kind });
  if (options.format) sp.set("format", options.format);
  if (options.style) sp.set("style", options.style);
  if (options.version !== undefined) sp.set("v", String(options.version));
  return `/api/map-render/${encodeURIComponent(realm)}/nation/${encodeURIComponent(nationIdOrSlug)}?${sp.toString()}`;
}
