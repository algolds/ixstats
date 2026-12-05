/**
 * The map editor's tool rail: six task slots, the variants inside each, and one shortcut table with no clashes.
 * Pure, so the rail, the floating dock and the keyboard handler all read the same model.
 */
import type { EditorMode } from "~/hooks/map-editor/editor-types";
import type { BorderEditMode } from "~/hooks/useBorderEditor";

export type ToolSlotId = "select" | "build" | "shape" | "region" | "place" | "water" | "measure";

export type BuildToolVariant = "nation" | "continent" | "coastline" | "terrain";

export type ToolVariant =
  | "click"
  | "lasso"
  | BuildToolVariant
  | "reshape"
  | "split"
  | "merge"
  | "brush"
  | "trace"
  | "transform"
  | "draw"
  | "city"
  | "place"
  | "peak"
  | "label"
  | "river"
  | "lake"
  | "route"
  | "ruler";

export interface ToolVariantEntry {
  id: ToolVariant;
  label: string;
  /** A direct key for this variant (picks the slot and the variant); variants without one use their slot key */
  shortcut?: string;
}

export interface ToolSlot {
  id: ToolSlotId;
  label: string;
  shortcut: string;
  variants: readonly ToolVariantEntry[];
}

export const TOOL_SLOTS: readonly ToolSlot[] = [
  {
    id: "select",
    label: "Select",
    shortcut: "V",
    variants: [
      { id: "click", label: "Click" },
      { id: "lasso", label: "Lasso", shortcut: "L" },
    ],
  },
  {
    id: "build",
    label: "Build",
    shortcut: "Q",
    variants: [
      { id: "nation", label: "New nation" },
      { id: "continent", label: "New continent" },
      { id: "coastline", label: "Coastline", shortcut: "S" },
      { id: "terrain", label: "Terrain" },
    ],
  },
  {
    id: "shape",
    label: "Shape",
    shortcut: "E",
    variants: [
      { id: "reshape", label: "Reshape" },
      { id: "split", label: "Split", shortcut: "X" },
      { id: "merge", label: "Merge", shortcut: "M" },
      { id: "brush", label: "Brush", shortcut: "B" },
      { id: "trace", label: "Trace", shortcut: "T" },
      { id: "transform", label: "Transform" },
    ],
  },
  { id: "region", label: "Draw region", shortcut: "R", variants: [{ id: "draw", label: "Draw" }] },
  {
    id: "place",
    label: "Place",
    shortcut: "C",
    variants: [
      { id: "city", label: "City" },
      { id: "place", label: "Place", shortcut: "P" },
      { id: "peak", label: "Peak", shortcut: "K" },
      { id: "label", label: "Label", shortcut: "N" },
    ],
  },
  {
    id: "water",
    label: "Water and routes",
    shortcut: "W",
    variants: [
      { id: "river", label: "River" },
      { id: "lake", label: "Lake", shortcut: "I" },
      { id: "route", label: "Route", shortcut: "O" },
    ],
  },
  { id: "measure", label: "Measure", shortcut: "U", variants: [{ id: "ruler", label: "Ruler" }] },
];

const EDITOR_MODES: Partial<Record<ToolVariant, EditorMode>> = {
  click: "view",
  lasso: "lasso-select",
  draw: "add-subdivision",
  city: "add-city",
  place: "add-poi",
  peak: "add-peak",
  river: "add-river",
  lake: "add-lake",
  route: "add-route",
  ruler: "ruler",
};

/** The border editor modes a Shape variant starts (freehand is not offered). */
export type ShapeBorderMode = "select" | "vertex_edit" | "split" | "merge" | "trace" | "brush";

const BORDER_MODES: Partial<Record<ToolVariant, ShapeBorderMode>> = {
  reshape: "vertex_edit",
  split: "split",
  merge: "merge",
  brush: "brush",
  trace: "trace",
};

/** The editor mode a slot variant starts; null for the Shape variants, which drive the border editor. */
export const editorModeFor = (slot: ToolSlotId, variant: ToolVariant): EditorMode | null =>
  TOOL_SLOTS.find((s) => s.id === slot)?.variants.some((v) => v.id === variant)
    ? (EDITOR_MODES[variant] ?? null)
    : null;

export const borderModeFor = (variant: ToolVariant): ShapeBorderMode | null =>
  BORDER_MODES[variant] ?? null;

/** Edit modes mean "a placed feature is selected", so they belong to Select. */
const MODE_SLOTS: Partial<Record<EditorMode, ToolSlotId>> = {
  view: "select",
  "lasso-select": "select",
  "add-subdivision": "region",
  "edit-subdivision": "select",
  "split-subdivision": "shape",
  paint: "shape",
  "add-city": "place",
  "edit-city": "select",
  "add-poi": "place",
  "edit-poi": "select",
  "add-peak": "place",
  "edit-peak": "select",
  "add-river": "water",
  "edit-river": "select",
  "add-lake": "water",
  "edit-lake": "select",
  "add-route": "water",
  "edit-route": "select",
  ruler: "measure",
};

export const slotForEditorMode = (mode: EditorMode): ToolSlotId | null => MODE_SLOTS[mode] ?? null;

export interface SlotContext {
  selectionKind: "nation" | "region" | "other" | null;
  /** A nation is active to add cities, regions, places and routes to */
  hasNation: boolean;
  /** A realm map editor in the world editor: realm labels need no nation */
  canLabel: boolean;
  isPhone: boolean;
  isCountryEditor: boolean;
  /** False in World Mode where only the world map canvas (no interior EditorMap) is mounted. */
  hasInteriorCanvas?: boolean;
  /** World Mode editor with map-building permissions (New Nation, Continent, Coastline, Terrain, Transform). */
  canBuild?: boolean;
  /** Granular `map_coastline` permission gating Continent, Coastline, and Terrain variants. */
  canEditCoastline?: boolean;
  /** Allows the Water & routes slot to draw realm-level water/routes when no nation is active. */
  canRealmWater?: boolean;
}

const PHONE_SLOTS: ReadonlySet<ToolSlotId> = new Set(["select", "place", "measure"]);
const NATION_SLOTS: ReadonlySet<ToolSlotId> = new Set(["region", "place", "water"]);
const COASTLINE_VARIANTS: ReadonlySet<ToolVariant> = new Set(["continent", "coastline", "terrain"]);

/** Slots shown on the rail (Country Editor hides the World-only Build slot). */
export function visibleSlotsFor(isCountryEditor: boolean): readonly ToolSlot[] {
  return isCountryEditor ? TOOL_SLOTS.filter((s) => s.id !== "build") : TOOL_SLOTS;
}

/** Returns a tooltip reason if `variant` is gated off by missing map powers, else undefined. */
export function variantDisabledReason(
  variant: ToolVariant,
  ctx: Pick<SlotContext, "canEditCoastline">
): string | undefined {
  if (COASTLINE_VARIANTS.has(variant) && ctx.canEditCoastline === false) {
    return "Requires the Coastline & Terrain power";
  }
  return undefined;
}

export function slotEnabled(slot: ToolSlotId, ctx: SlotContext): boolean {
  if (ctx.isPhone && !PHONE_SLOTS.has(slot)) return false;
  if (ctx.hasInteriorCanvas === false && slot === "measure") return false;
  if (slot === "build") return !ctx.isCountryEditor && Boolean(ctx.canBuild);
  if (slot === "water" && !ctx.hasNation) return !ctx.isCountryEditor && Boolean(ctx.canRealmWater);
  if (!ctx.hasNation && NATION_SLOTS.has(slot)) return slot === "place" && ctx.canLabel;
  if (slot === "shape") {
    return (
      ctx.selectionKind === "nation" ||
      ctx.selectionKind === "region" ||
      (!ctx.isCountryEditor && Boolean(ctx.canBuild))
    );
  }
  return true;
}

export const shortcutTable = (): Record<string, ToolSlotId> =>
  Object.fromEntries(TOOL_SLOTS.map((s) => [s.shortcut, s.id]));

/** Direct variant keys (L picks Lasso), keyed by upper-case letter. */
export const variantShortcutTable = (): Record<string, { slot: ToolSlotId; variant: ToolVariant }> =>
  Object.fromEntries(
    TOOL_SLOTS.flatMap((s) =>
      s.variants.flatMap((v) => (v.shortcut ? [[v.shortcut, { slot: s.id, variant: v.id }] as const] : []))
    )
  );

const invert = <K extends string, V extends string>(record: Partial<Record<K, V>>) =>
  Object.fromEntries(Object.entries(record).map(([k, v]) => [v, k])) as Partial<Record<V, K>>;

const VARIANT_BY_EDITOR_MODE = invert(EDITOR_MODES);
const VARIANT_BY_BORDER_MODE = invert(BORDER_MODES);

/** The variant an editor mode was started from; null for modes no variant starts (edit modes, imports). */
export const variantForEditorMode = (mode: EditorMode): ToolVariant | null =>
  VARIANT_BY_EDITOR_MODE[mode] ?? null;

export const variantForBorderMode = (mode: BorderEditMode): ToolVariant | null =>
  mode === "freehand" ? null : (VARIANT_BY_BORDER_MODE[mode] ?? null);

const REGION_SHAPE_VARIANTS: ReadonlySet<ToolVariant> = new Set(["reshape", "split"]);

/**
 * A slot's variants for what is selected. In the country editor a player reshapes only their own nation's outline
 * (their changes become requests; split, merge, brush and trace would touch neighbours).
 */
export function variantsFor(
  slot: ToolSlotId,
  selectionKind: SlotContext["selectionKind"],
  hasNation = true,
  countryEditor = false,
  hasInteriorCanvas = true,
  canBuild = false
) {
  const variants = TOOL_SLOTS.find((s) => s.id === slot)?.variants ?? [];
  if (slot === "select" && !hasInteriorCanvas) return variants.filter((v) => v.id === "click");
  if (slot === "shape") {
    if (selectionKind === "nation" && countryEditor) return variants.filter((v) => v.id === "reshape");
    if (selectionKind === "region") return variants.filter((v) => REGION_SHAPE_VARIANTS.has(v.id));
    if (selectionKind === "nation") {
      return canBuild && !countryEditor ? variants : variants.filter((v) => v.id !== "transform");
    }
    return canBuild && !countryEditor ? variants.filter((v) => v.id === "transform") : [];
  }
  if (slot === "place" && !hasNation) return variants.filter((v) => v.id === "label");
  return variants;
}
