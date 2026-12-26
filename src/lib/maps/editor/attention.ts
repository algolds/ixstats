/**
 * "Needs attention": what a realm admin should look at. Realm-wide items (linking problems, player requests) come from
 * the server's validation; a nation's items (overlaps, regions over the border, stray cities, gaps, missing wiki
 * articles) are measured from the features the editor has loaded for it. Pure.
 */
import { area } from "@turf/area";
import { bbox } from "@turf/bbox";
import { booleanPointInPolygon } from "@turf/boolean-point-in-polygon";
import { difference } from "@turf/difference";
import { featureCollection, feature as toFeature } from "@turf/helpers";
import { intersect } from "@turf/intersect";
import type { MultiPolygon, Polygon } from "geojson";
import type { EditorFeature } from "~/hooks/map-editor/editor-types";
import { splitAtSeam } from "./building-geom-ops";

export type AttentionKind =
  | "request"
  | "map-note"
  | "shapeless-nation"
  | "broken-link"
  | "name-mismatch"
  | "fact-mismatch"
  | "overlap"
  | "gap"
  | "region-outside"
  | "city-outside-region"
  | "place-in-ocean"
  | "missing-wiki";

/** What is wrong with every item of a kind, said once above them; the other kinds say it in each label. */
const ATTENTION_HEADERS: Partial<Record<AttentionKind, string>> = {
  "shapeless-nation": "No shape on the map",
  "region-outside": "Over the border",
  "place-in-ocean": "Outside the land or border",
  "city-outside-region": "Outside every region",
  gap: "Ground in no region",
  "missing-wiki": "No wiki article",
};

/** The items grouped under their headers, in the order first seen; items without a header share a group. */
export function attentionGroups(items: readonly AttentionItem[]) {
  const groups = new Map<string | undefined, AttentionItem[]>();
  for (const item of items) {
    const header = ATTENTION_HEADERS[item.kind];
    groups.set(header, [...(groups.get(header) ?? []), item]);
  }
  return [...groups].map(([header, members]) => ({ header, items: members }));
}

export interface AttentionItem {
  id: string;
  kind: AttentionKind;
  /** The subject's name, or a sentence for kinds without a header */
  label: string;
  featureId?: string;
  countryId?: string;
  /** A player's map edit request waiting for review */
  requestId?: string;
  /** An unresolved realm-admin map note */
  noteId?: string;
  /** Anchor coordinates `[lng, lat]` for spot-pinned notes */
  coordinates?: [number, number];
}

interface ValidationIssue {
  type: string;
  countryId: string;
  countryName: string;
  featureId?: string;
}

interface LinkedPair {
  countryId: string;
  countryName: string;
  featureId: string;
  featureName: string;
}

const REQUEST_SUBJECTS: Record<string, string> = {
  border_adjust: "its border",
  subdivision: "a region",
  city: "a city",
  poi: "a place",
};

/** What a player request asks to change: "its border", "a city"… */
export const requestSubject = (editType: string) => REQUEST_SUBJECTS[editType] ?? "the map";

/** Pending player requests for this realm, newest first as the server sends them. */
export function requestAttention(
  requests: readonly { id: string; countryName: string; editType: string }[]
): AttentionItem[] {
  return requests.map((r) => ({
    id: `request:${r.id}`,
    kind: "request" as const,
    label: `${r.countryName} asks to change ${requestSubject(r.editType)}`,
    requestId: r.id,
  }));
}

const FACT_FIELD_LABEL: Record<"area" | "capital" | "largestCity", string> = {
  area: "land area",
  capital: "capital",
  largestCity: "largest city",
};

/** Stated-vs-measured fact mismatches when a realm uses "players state their own" facts (Batch 5). */
export function factMismatchAttention(
  mismatches: readonly {
    countryId: string;
    countryName: string;
    field: "area" | "capital" | "largestCity";
    measured: string;
    stated: string;
  }[]
): AttentionItem[] {
  return mismatches.map((m) => ({
    id: `fact-mismatch:${m.countryId}:${m.field}`,
    kind: "fact-mismatch" as const,
    label: `${m.countryName} ${FACT_FIELD_LABEL[m.field]}: map says ${m.measured}, stated ${m.stated}`,
    countryId: m.countryId,
  }));
}

/** Unresolved realm-admin map notes pinned to a spot or nation (Batch 6). */
export function noteAttention(
  notes: readonly {
    id: string;
    text: string;
    nationName?: string | null;
    featureId?: string | null;
    countryId?: string | null;
    coordinates?: [number, number] | null;
  }[]
): AttentionItem[] {
  return notes.map((n) => ({
    id: `note:${n.id}`,
    kind: "map-note" as const,
    label: n.nationName ? `Note on ${n.nationName}: ${n.text}` : `Map note: ${n.text}`,
    noteId: n.id,
    featureId: n.featureId ?? undefined,
    countryId: n.countryId ?? undefined,
    coordinates: n.coordinates ?? undefined,
  }));
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Linking problems across the realm (the server's linkage validation). */
export function realmAttention(
  validation: { issues: readonly ValidationIssue[]; linked: readonly LinkedPair[] } | undefined
): AttentionItem[] {
  if (!validation) return [];
  const items: AttentionItem[] = [];
  for (const issue of validation.issues) {
    if (issue.type === "no_map_link" || issue.type === "orphan_geometry") {
      items.push({
        id: `shapeless:${issue.countryId}`,
        kind: "shapeless-nation",
        label: issue.countryName,
        countryId: issue.countryId,
      });
    } else if (issue.type === "stale_map_link" && issue.featureId) {
      items.push({
        id: `broken:${issue.featureId}`,
        kind: "broken-link",
        label: "A shape is linked to a nation that no longer exists",
        featureId: issue.featureId,
      });
    }
  }
  for (const pair of validation.linked) {
    if (!sameName(pair.countryName, pair.featureName)) {
      items.push({
        id: `mismatch:${pair.countryId}`,
        kind: "name-mismatch",
        label: `Shape “${pair.featureName}” is named differently from ${pair.countryName}`,
        countryId: pair.countryId,
        featureId: pair.featureId,
      });
    }
  }
  return items;
}

type Area = Polygon | MultiPolygon;

/** Ground smaller than this (km²) is drawing noise, not a problem worth showing. */
const NOISE_KM2 = 1;

const areaKm2 = (geometry: Area | null | undefined) =>
  geometry ? area(toFeature(geometry)) / 1_000_000 : 0;

const boxesTouch = (a: number[], b: number[]) =>
  a[0]! <= b[2]! && b[0]! <= a[2]! && a[1]! <= b[3]! && b[1]! <= a[3]!;

const isArea = (geometry: unknown): geometry is Area => {
  const type = (geometry as { type?: string } | null)?.type;
  return type === "Polygon" || type === "MultiPolygon";
};

interface Region {
  feature: EditorFeature;
  geometry: Area;
  box: number[];
}

function overlaps(regions: readonly Region[]): AttentionItem[] {
  const items: AttentionItem[] = [];
  regions.forEach((a, i) => {
    for (const b of regions.slice(i + 1)) {
      if (!boxesTouch(a.box, b.box)) continue;
      try {
        const shared = intersect(featureCollection([toFeature(a.geometry), toFeature(b.geometry)]));
        if (areaKm2(shared?.geometry) > NOISE_KM2) {
          items.push({
            id: `overlap:${a.feature.id}:${b.feature.id}`,
            kind: "overlap",
            label: `${a.feature.name} overlaps ${b.feature.name}`,
            featureId: a.feature.id,
          });
        }
      } catch {
        // Ignore degenerate polygons so a single bad geometry never crashes the outline.
      }
    }
  });
  return items;
}

function outsideBorder(regions: readonly Region[], outline: Area): AttentionItem[] {
  const outlineFeat = toFeature(outline);
  return regions
    .filter((r) => {
      try {
        const outside = difference(featureCollection([toFeature(r.geometry), outlineFeat]));
        return areaKm2(outside?.geometry) > NOISE_KM2;
      } catch {
        return false;
      }
    })
    .map((r) => ({
      id: `outside:${r.feature.id}`,
      kind: "region-outside" as const,
      label: r.feature.name,
      featureId: r.feature.id,
    }));
}

function strayCities(
  features: readonly EditorFeature[],
  regions: readonly Region[]
): AttentionItem[] {
  if (regions.length === 0) return [];
  return features
    .filter((f) => f.type === "city" && f.coordinates)
    .filter((f) => !regions.some((r) => booleanPointInPolygon(f.coordinates!, r.geometry)))
    .map((f) => ({
      id: `stray:${f.id}`,
      kind: "city-outside-region" as const,
      label: f.name,
      featureId: f.id,
    }));
}

function strandedPlaces(features: readonly EditorFeature[], outline: Area): AttentionItem[] {
  return features
    .filter(
      (f) =>
        (f.type === "city" || f.type === "poi" || f.type === "peak") &&
        f.coordinates &&
        !booleanPointInPolygon(f.coordinates, outline)
    )
    .map((f) => ({
      id: `stranded:${f.id}`,
      kind: "place-in-ocean" as const,
      label: f.name,
      featureId: f.id,
      coordinates: f.coordinates,
    }));
}

/** A nation's own problems, measured from its loaded features. */
export function nationAttention(input: {
  features: readonly EditorFeature[];
  outline: Area | null;
  gaps: readonly EditorFeature[];
}): AttentionItem[] {
  const regions: Region[] = input.features
    .filter((f) => f.type === "subdivision" && isArea(f.geometry))
    .map((f) => ({ feature: f, geometry: f.geometry as Area, box: bbox(f.geometry as Area) }));
  // Regions are stored split at 180°, and a border that jumps there would leave them outside it
  const outline = input.outline && splitAtSeam(input.outline);
  return [
    ...overlaps(regions),
    ...(outline ? outsideBorder(regions, outline) : []),
    ...(outline ? strandedPlaces(input.features, outline) : []),
    ...strayCities(input.features, regions),
    ...input.gaps.map((g, i) => ({
      id: `gap:${g.id}`,
      kind: "gap" as const,
      label: `Gap ${i + 1}`,
      featureId: g.id,
    })),
    ...regions
      .filter((r) => !r.feature.properties.wikiPageTitle)
      .map((r) => ({
        id: `wiki:${r.feature.id}`,
        kind: "missing-wiki" as const,
        label: r.feature.name,
        featureId: r.feature.id,
      })),
  ];
}
