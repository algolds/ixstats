/**
 * The editor outline's lists: a nation's features in sections, and the realm's nations split into claimed nations
 * and unclaimed shapes. Pure; the drill level itself is derived from the editor's active nation, never stored.
 */
import type { EditorFeature, FeatureType } from "~/hooks/map-editor/editor-types";

export type OutlineSectionId = "regions" | "cities" | "places" | "water" | "routes" | "labels";

const SECTIONS: readonly { id: OutlineSectionId; label: string; types: readonly FeatureType[] }[] =
  [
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
export function featureSections(
  features: readonly EditorFeature[],
  filter: string
): OutlineSection[] {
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
  return {
    claimed: shown.filter((n) => n.isClaimed),
    unclaimed: shown.filter((n) => !n.isClaimed),
  };
}

export type NationSort = "name" | "size" | "issues";

export const NATION_SORTS: readonly { value: NationSort; label: string }[] = [
  { value: "name", label: "Name" },
  { value: "size", label: "Size" },
  { value: "issues", label: "Issues" },
];

/**
 * Orders nations by name, by area (largest first, unknown area last), or by open issues (most first). Ties fall back
 * to name. `issueCount` says how many attention items a nation has. Returns a new array.
 */
export function sortNations<T extends { displayName: string; areaSqKm?: number | null }>(
  nations: readonly T[],
  by: NationSort,
  issueCount: (nation: T) => number
): T[] {
  const scored = nations.map((nation) => ({
    nation,
    area: nation.areaSqKm ?? -1,
    issues: by === "issues" ? issueCount(nation) : 0,
  }));
  scored.sort((a, b) => {
    if (by === "size" && a.area !== b.area) return b.area - a.area;
    if (by === "issues" && a.issues !== b.issues) return b.issues - a.issues;
    return a.nation.displayName.localeCompare(b.nation.displayName);
  });
  return scored.map((s) => s.nation);
}

const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

/** "1,204,330 km² · 12 regions · 8.4M people", leaving out the parts that are missing. */
export function nationStatsLine(stats: {
  areaSqKm: number | null;
  regionCount: number;
  population: number | null;
}): string | undefined {
  const parts: string[] = [];
  if (stats.areaSqKm != null)
    parts.push(`${Math.round(stats.areaSqKm).toLocaleString("en-US")} km²`);
  if (stats.regionCount > 0)
    parts.push(`${stats.regionCount} ${stats.regionCount === 1 ? "region" : "regions"}`);
  if (stats.population != null) parts.push(`${compact.format(stats.population)} people`);
  return parts.length > 0 ? parts.join(" · ") : undefined;
}
