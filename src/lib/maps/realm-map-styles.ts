/**
 * Saved map styles per realm (Batch 4: Output).
 * Stored inside `Realm.settings.map.savedStyles` with `defaultStyleId` selecting the realm's
 * default view on `/maps` (viewers can still toggle layers freely). Client-safe.
 */
import { z } from "zod";

const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const STYLE_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;

export const MAP_STYLE_FONTS = ["sans", "serif", "display", "mono"] as const;
export type MapStyleFont = (typeof MAP_STYLE_FONTS)[number];

export const MAP_STYLE_PRESETS = ["political", "physical", "regional", "custom"] as const;
export type MapStylePreset = (typeof MAP_STYLE_PRESETS)[number];

export const RealmMapStylePaletteSchema = z.object({
  ocean: z.string().regex(HEX_COLOR).default("#cfe4f5"),
  land: z.string().regex(HEX_COLOR).default("#e7e3d4"),
  border: z.string().regex(HEX_COLOR).default("#334155"),
  borderWidth: z.number().min(0.25).max(6).default(1.2),
  labelColor: z.string().regex(HEX_COLOR).default("#0f172a"),
  highlightColor: z.string().regex(HEX_COLOR).default("#2563eb"),
  defaultNationFill: z.string().regex(HEX_COLOR).default("#93c5fd"),
});

export type RealmMapStylePalette = z.infer<typeof RealmMapStylePaletteSchema>;

export const RealmMapStyleSchema = z.object({
  id: z.string().regex(STYLE_ID),
  name: z.string().trim().min(1).max(60),
  preset: z.enum(MAP_STYLE_PRESETS).default("custom"),
  /** Layer keys shown by default: background, political, altitudes, climate, rivers, lakes, icecaps, subdivisions, cities, labels */
  layers: z.array(z.string().min(1).max(32)).min(1).max(16),
  palette: RealmMapStylePaletteSchema,
  labelFont: z.enum(MAP_STYLE_FONTS).default("sans"),
  showGrid: z.boolean().default(false),
});

export type RealmMapStyle = z.infer<typeof RealmMapStyleSchema>;

export const SavedStylesListSchema = z
  .array(RealmMapStyleSchema)
  .max(20)
  .refine((styles) => new Set(styles.map((s) => s.id)).size === styles.length, {
    message: "Style ids must be unique",
  });

/** Built-in starter styles available to every realm out of the box. */
export const DEFAULT_REALM_STYLES: readonly RealmMapStyle[] = [
  {
    id: "political",
    name: "Political",
    preset: "political",
    layers: ["background", "political", "rivers", "lakes", "cities", "labels"],
    palette: {
      ocean: "#cfe4f5",
      land: "#ece8dc",
      border: "#334155",
      borderWidth: 1.2,
      labelColor: "#0f172a",
      highlightColor: "#2563eb",
      defaultNationFill: "#93c5fd",
    },
    labelFont: "sans",
    showGrid: false,
  },
  {
    id: "physical",
    name: "Physical",
    preset: "physical",
    layers: ["background", "altitudes", "rivers", "lakes", "icecaps", "labels"],
    palette: {
      ocean: "#bdd8ee",
      land: "#c8ddb4",
      border: "#475569",
      borderWidth: 0.9,
      labelColor: "#1e293b",
      highlightColor: "#0284c7",
      defaultNationFill: "#c8ddb4",
    },
    labelFont: "serif",
    showGrid: true,
  },
  {
    id: "regional",
    name: "Regional",
    preset: "regional",
    layers: ["background", "political", "subdivisions", "rivers", "lakes", "cities", "labels"],
    palette: {
      ocean: "#d6e6f2",
      land: "#f1ede4",
      border: "#1e293b",
      borderWidth: 1.4,
      labelColor: "#0f172a",
      highlightColor: "#0d9488",
      defaultNationFill: "#a7f3d0",
    },
    labelFont: "sans",
    showGrid: false,
  },
];

/** Returns the realm's effective style list (custom saved styles merged with built-in defaults). */
export function resolveRealmStyles(saved?: readonly RealmMapStyle[]): RealmMapStyle[] {
  if (!saved || saved.length === 0) return [...DEFAULT_REALM_STYLES];
  const byId = new Map<string, RealmMapStyle>(DEFAULT_REALM_STYLES.map((s) => [s.id, s]));
  for (const s of saved) byId.set(s.id, s);
  return [...byId.values()];
}

/** Finds a style by id (falling back to the realm's defaultStyleId, then Political). */
export function pickRealmStyle(
  saved: readonly RealmMapStyle[] | undefined,
  requestedStyleId?: string | null,
  defaultStyleId?: string | null
): RealmMapStyle {
  const all = resolveRealmStyles(saved);
  if (requestedStyleId) {
    const exact = all.find((s) => s.id === requestedStyleId);
    if (exact) return exact;
  }
  if (defaultStyleId) {
    const def = all.find((s) => s.id === defaultStyleId);
    if (def) return def;
  }
  return all[0] ?? DEFAULT_REALM_STYLES[0]!;
}

/** CSS/SVG font-family stack for a saved style's `labelFont`. */
export function svgFontFamily(font: MapStyleFont): string {
  switch (font) {
    case "serif":
      return "Georgia, 'Times New Roman', serif";
    case "display":
      return "'Palatino Linotype', 'Book Antiqua', Georgia, serif";
    case "mono":
      return "ui-monospace, SFMono-Regular, Menlo, monospace";
    default:
      return "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
  }
}
