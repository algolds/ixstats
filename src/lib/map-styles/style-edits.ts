/**
 * The admin's edits to the built-in map style (`standard.json`): only what differs per layer is stored, so a
 * release that changes the built-in style still reaches the maps. Layers the built-in style lacks are ignored,
 * because the map code addresses its layers by id.
 */
import * as z from "zod";

const properties = z.record(z.string(), z.json());
const layerEditSchema = z.object({
  /** Changed properties; null takes the built-in one away. */
  paint: properties.optional(),
  layout: properties.optional(),
  minzoom: z.number().nullish(),
  maxzoom: z.number().nullish(),
});

export const styleEditsSchema = z.object({ layers: z.record(z.string(), layerEditSchema) });
export type StyleEdits = z.infer<typeof styleEditsSchema>;
type LayerEdit = z.infer<typeof layerEditSchema>;
type Properties = z.infer<typeof properties>;

/** The parts of a map style this file reads; a style keeps its other keys. */
export const editableStyleSchema = z.looseObject({
  layers: z.array(
    z.looseObject({
      id: z.string(),
      paint: properties.optional(),
      layout: properties.optional(),
      minzoom: z.number().optional(),
      maxzoom: z.number().optional(),
    })
  ),
});
export type EditableStyle = z.infer<typeof editableStyleSchema>;

const PROPERTY_GROUPS = ["paint", "layout"] as const;
const ZOOM_LIMITS = ["minzoom", "maxzoom"] as const;

function diffProperties(from: Properties = {}, to: Properties = {}): Properties | undefined {
  const keys = [...new Set([...Object.keys(from), ...Object.keys(to)])];
  const changed = keys.filter((key) => JSON.stringify(from[key]) !== JSON.stringify(to[key]));
  return changed.length > 0
    ? Object.fromEntries(changed.map((key) => [key, to[key] ?? null]))
    : undefined;
}

/** What `edited` changes in the layers it shares with `base`. */
export function diffStyle(base: EditableStyle, edited: EditableStyle): StyleEdits {
  const editedById = new Map(edited.layers.map((layer) => [layer.id, layer]));
  const layers: StyleEdits["layers"] = {};
  for (const layer of base.layers) {
    const next = editedById.get(layer.id);
    if (!next) continue;
    const edit: LayerEdit = {};
    for (const group of PROPERTY_GROUPS) {
      const changed = diffProperties(layer[group], next[group]);
      if (changed) edit[group] = changed;
    }
    for (const limit of ZOOM_LIMITS) {
      if (layer[limit] !== next[limit]) edit[limit] = next[limit] ?? null;
    }
    if (Object.keys(edit).length > 0) layers[layer.id] = edit;
  }
  return { layers };
}

const withoutNulls = (values: Properties): Properties =>
  Object.fromEntries(Object.entries(values).filter(([, value]) => value !== null));

/** `base` with the stored edits applied; `base` itself is left alone. */
export function applyStyleEdits<T extends EditableStyle>(base: T, edits: StyleEdits): T {
  const layers = base.layers.map((layer) => {
    const edit = edits.layers[layer.id];
    if (!edit) return layer;
    const next = { ...layer };
    for (const group of PROPERTY_GROUPS) {
      if (edit[group]) next[group] = withoutNulls({ ...layer[group], ...edit[group] });
    }
    for (const limit of ZOOM_LIMITS) {
      const value = edit[limit];
      if (value === null) delete next[limit];
      else if (value !== undefined) next[limit] = value;
    }
    return next;
  });
  return { ...base, layers };
}

/** The edits the maps in this browser use: none until `load-maplibre` has fetched them. */
let current: StyleEdits = { layers: {} };
export const setCurrentStyleEdits = (edits: StyleEdits): void => void (current = edits);
export const currentStyleEdits = (): StyleEdits => current;

/** The admin's value for one style property, for map code that sets that property itself; else `builtIn`. */
export function editedStyle<T>(
  layerId: string,
  group: (typeof PROPERTY_GROUPS)[number],
  property: string,
  builtIn: T
): T {
  return (current.layers[layerId]?.[group]?.[property] as T | null | undefined) ?? builtIn;
}
