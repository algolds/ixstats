/**
 * The editor outline's lists: a nation's features in sections, and the realm's nations split into claimed nations
 * and unclaimed shapes. Pure; the drill level itself is derived from the editor's active nation, never stored.
 */
import type { EditorFeature, FeatureType } from "~/hooks/map-editor/editor-types";

export type OutlineSectionId = "regions" | "cities" | "places" | "water" | "routes" | "labels";

const SECTIONS: readonly { id: OutlineSectionId; label: string; types: readonly FeatureType[] }[] = [
  { id: "regions", label: "Regions", types: ["subdivision"] },
  { id: "cities", label: "Cities", types: ["city"] },
  { id: "places", label: "Places", types: ["poi", "storyPin", "peak"] },
  { id: "water", label: "Water", types: ["river", "lake"] },
  { id: "routes", label: "Routes", types: ["route"] },
  { id: "labels", label: "Labels", types: ["mapLabel"] },
];

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
const matches = (name: string, filter: string) =>
  !filter || name.toLowerCase().includes(filter.trim().toLowerCase());

export interface OutlineSection {
  id: OutlineSectionId;
  label: string;
  items: EditorFeature[];
}

/** A nation's features by section, filtered by name; empty sections are left out. */
export function featureSections(features: readonly EditorFeature[], filter: string): OutlineSection[] {
  return SECTIONS.map(({ id, label, types }) => ({
    id,
    label,
    items: features.filter((f) => types.includes(f.type) && matches(f.name, filter)).sort(byName),
  })).filter((section) => section.items.length > 0);
}

/** The realm's shapes: claimed nations and unclaimed shapes, each filtered by name and sorted. */
export function splitNations<T extends { displayName: string; isClaimed: boolean }>(
  nations: readonly T[],
  filter: string
): { claimed: T[]; unclaimed: T[] } {
  const shown = nations
    .filter((n) => matches(n.displayName, filter))
    .sort((a, b) => a.displayName.localeCompare(b.displayName));
  return { claimed: shown.filter((n) => n.isClaimed), unclaimed: shown.filter((n) => !n.isClaimed) };
}
