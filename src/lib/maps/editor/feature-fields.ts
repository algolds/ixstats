/**
 * One field set per feature type, used both while placing a feature and once it exists. It holds only fields the
 * server saves (the old placement forms also showed founded year, region colour and lore, which were never stored).
 */
import type { EditorMode } from "~/hooks/map-editor/editor-types";
import { CITY_TYPE_OPTIONS, POI_CATEGORY_OPTIONS, SUBDIVISION_TYPE_OPTIONS } from "./option-lists";

export type FieldKind = "text" | "number" | "select" | "switch" | "textarea";

export interface FieldDef {
  key: string;
  label: string;
  kind: FieldKind;
  options?: readonly { value: string; label: string }[];
  placeholder?: string;
}

export type FormKind = "city" | "subdivision" | "poi" | "peak" | "river" | "lake";
export type FieldValue = string | number | boolean | undefined;
export type FieldValues = Record<string, FieldValue>;

const NAME: FieldDef = { key: "name", label: "Name", kind: "text" };
const LEVEL_OPTIONS = [
  { value: "1", label: "First level" },
  { value: "2", label: "Second level" },
  { value: "3", label: "Third level" },
] as const;

export const FEATURE_FIELDS: Record<FormKind, readonly FieldDef[]> = {
  city: [
    NAME,
    { key: "cityType", label: "Type", kind: "select", options: CITY_TYPE_OPTIONS },
    { key: "population", label: "Population", kind: "number" },
    { key: "isNationalCapital", label: "National capital", kind: "switch" },
    { key: "isSubdivisionCapital", label: "Region capital", kind: "switch" },
  ],
  subdivision: [
    NAME,
    { key: "type", label: "Type", kind: "select", options: SUBDIVISION_TYPE_OPTIONS },
    { key: "level", label: "Level", kind: "select", options: LEVEL_OPTIONS },
    { key: "capital", label: "Capital", kind: "text" },
    { key: "population", label: "Population", kind: "number" },
  ],
  poi: [
    NAME,
    { key: "category", label: "Category", kind: "select", options: POI_CATEGORY_OPTIONS },
    { key: "description", label: "Description", kind: "textarea" },
  ],
  peak: [NAME, { key: "elevation", label: "Elevation (m)", kind: "number" }],
  river: [NAME],
  lake: [NAME],
};

const DEFAULTS: Partial<Record<FormKind, FieldValues>> = {
  city: { cityType: "city", isNationalCapital: false, isSubdivisionCapital: false },
  subdivision: { level: 1 },
};

type PropertyValue = string | number | boolean | null | undefined | object;
type Properties = Record<string, PropertyValue>;

const asValue = (v: PropertyValue): FieldValue =>
  typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? v : undefined;

/** A placed feature's field values, read from its properties (peaks store elevation as elevationMeters). */
export function valuesFromProperties(kind: FormKind, name: string, properties: Properties): FieldValues {
  const values: FieldValues = { ...DEFAULTS[kind], name };
  for (const { key } of FEATURE_FIELDS[kind]) {
    if (key === "name") continue;
    const raw = asValue(properties[key]) ?? (key === "elevation" ? asValue(properties.elevationMeters) : undefined);
    if (raw !== undefined) values[key] = raw;
  }
  return values;
}

const PLACEMENT_FORMS: Partial<Record<EditorMode, FormKind>> = {
  "add-city": "city",
  "add-subdivision": "subdivision",
  "add-poi": "poi",
  "add-peak": "peak",
  "add-river": "river",
  "add-lake": "lake",
};

/** The field values held in an editor form (forms also hold coordinates and wiki fields, left out here). */
export function pickFieldValues(kind: FormKind, form: object): FieldValues {
  const entries = new Map<string, PropertyValue>(Object.entries(form));
  return Object.fromEntries(FEATURE_FIELDS[kind].map((f) => [f.key, asValue(entries.get(f.key))]));
}

export const formKindForMode = (mode: EditorMode): FormKind | null => PLACEMENT_FORMS[mode] ?? null;

const POINT_KINDS: ReadonlySet<FormKind> = new Set(["city", "poi", "peak"]);

/** What still stops Add, in words; null when the placement can be added. */
export function placementBlocker(
  kind: FormKind,
  form: { name?: string },
  pending: { coordinates: readonly number[] | null; geometry: object | null }
): string | null {
  const isPoint = POINT_KINDS.has(kind);
  if (isPoint ? !pending.coordinates : !pending.geometry) {
    return isPoint ? "Click the map to place it" : "Draw it on the map";
  }
  return form.name?.trim() ? null : "Give it a name";
}
