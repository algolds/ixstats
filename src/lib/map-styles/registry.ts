import standardStyleTemplate from "./standard.json";
import type { EditableStyle } from "./style-edits";

interface FontConfig {
  regular: string[];
  bold: string[];
  sans: string[];
}

/**
 * Recursively scans a style object to resolve placeholder fonts
 * with runtime-specific font arrays (DejaVu vs Noto Sans).
 */
function resolveStylePlaceholders(obj: any, glyphsUrl: string, fonts: FontConfig): any {
  if (Array.isArray(obj)) {
    if (obj.length === 1) {
      if (obj[0] === "__FONT_REGULAR__") return [...fonts.regular];
      if (obj[0] === "__FONT_BOLD__") return [...fonts.bold];
      if (obj[0] === "__FONT_SANS__") return [...fonts.sans];
    }
    return obj.map((item) => resolveStylePlaceholders(item, glyphsUrl, fonts));
  } else if (obj !== null && typeof obj === "object") {
    const res: any = {};
    for (const key of Object.keys(obj)) {
      res[key] = resolveStylePlaceholders(obj[key], glyphsUrl, fonts);
    }
    return res;
  }
  return obj;
}

/** Resolves the built-in map style: a MapLibre Style Specification object. */
export function getMapStyle(glyphsUrl: string, fonts: FontConfig): EditableStyle {
  // Deep clone and resolve placeholders
  const style = JSON.parse(JSON.stringify(standardStyleTemplate));
  style.glyphs = glyphsUrl;

  return resolveStylePlaceholders(style, glyphsUrl, fonts);
}
