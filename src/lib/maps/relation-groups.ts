/** A nation's relations as the /maps country card lists them and the map highlights them. */
import type { Feature } from "geojson";
import type { RouterOutputs } from "~/trpc/react";
import { sentenceCaseFor } from "~/lib/format/sentence-case";
import type { CardNation, RelationsGroup } from "./country-card-state";
import { SOVEREIGNTY_TYPES } from "./map-config";
import { pointsOf } from "./nation-territory";

export interface RelationRow {
  key: string;
  countryId: string | null;
  /** Set when the nation is known by its territory; the only name of territory with no nation record. */
  featureId: string | null;
  name: string;
  flag: string | null;
  detail: string | null;
}

/** One titled list of a group. */
export interface RelationSection {
  key: string;
  title: string;
  rows: RelationRow[];
  /** Whether the map shows its rows. */
  highlighted: boolean;
}

export interface RelationTargets {
  countryIds: string[];
  featureIds: string[];
}

type Sovereignty = RouterOutputs["geoSovereignty"]["getCountrySovereignty"];
type Alliance = RouterOutputs["diplomaticPolicies"]["getAlliances"][number];
type SovereigntyLink = Pick<
  Sovereignty["subjects"][number],
  "countryId" | "name" | "flag" | "relationshipType" | "autonomyLevel"
>;

export type LandBorderView = Pick<
  RouterOutputs["geoCore"]["getNeighbors"][number],
  "featureId" | "countryId" | "displayName" | "flag" | "lengthKm"
>;
export interface SovereigntyView {
  sovereign: SovereigntyLink | null;
  subjects: SovereigntyLink[];
}
export type AllianceView = Pick<Alliance, "id" | "name" | "visibility"> & {
  members: Pick<Alliance["members"][number], "countryId" | "country">[];
};
export type EmbassyView = Pick<
  RouterOutputs["diplomaticEmbassies"]["getEmbassies"][number],
  "id" | "countryId" | "country" | "countryFlag" | "role" | "status"
>;

/**
 * Each group's colour on the map and in its list. They differ in lightness as well as hue, read on the light map and on
 * light and dark lists, and stay clear of the selected nation's orange.
 */
export const RELATION_COLORS: Record<RelationsGroup, string> = {
  borders: "#1d6fe0",
  domains: "#8b2fe0",
  alliances: "#0e9f8e",
  embassies: "#e0408a",
};

function borderLength(km: number): string {
  const rounded = Math.round(km / 10) * 10;
  return rounded === 0 ? "under 10 km" : `${rounded.toLocaleString("en-US")} km`;
}

export function borderRows(borders: LandBorderView[]): RelationRow[] {
  return borders.map(({ featureId, countryId, displayName, flag, lengthKm }) => ({
    key: featureId,
    countryId,
    featureId,
    name: displayName,
    flag,
    detail: borderLength(lengthKm),
  }));
}

export function autonomyWord(level: number): "Full" | "Broad" | "Limited" | "Minimal" {
  if (level >= 0.75) return "Full";
  if (level >= 0.5) return "Broad";
  return level >= 0.25 ? "Limited" : "Minimal";
}

function sovereigntyRow(link: SovereigntyLink): RelationRow {
  const { countryId, name, flag, relationshipType, autonomyLevel } = link;
  const label = SOVEREIGNTY_TYPES.find((t) => t.value === relationshipType)?.label;
  // "LoN" is the one proper name among the labels
  const relationship = sentenceCaseFor(label ?? relationshipType, "LoN");
  return {
    key: countryId,
    countryId,
    featureId: null,
    name,
    flag,
    detail: `${relationship}, ${autonomyWord(autonomyLevel).toLowerCase()} autonomy`,
  };
}

/** Who the nation is under, or else the nations under it. */
export function domainRows({ sovereign, subjects }: SovereigntyView): {
  title: "Domains" | "Sovereign";
  rows: RelationRow[];
} {
  return sovereign
    ? { title: "Sovereign", rows: [sovereigntyRow(sovereign)] }
    : { title: "Domains", rows: subjects.map(sovereigntyRow) };
}

/**
 * The nation's public alliances, each with its other members. The server also sends a member's own player the private
 * and secret ones, which the card never shows.
 */
export function publicAlliances(
  alliances: AllianceView[],
  countryId: string
): { id: string; name: string; members: RelationRow[] }[] {
  return alliances
    .filter((alliance) => alliance.visibility === "public")
    .map(({ id, name, members }) => ({
      id,
      name,
      members: members
        .filter((member) => member.countryId !== countryId)
        .map(({ countryId: memberId, country }) => ({
          key: memberId,
          countryId: memberId,
          featureId: null,
          name: country.name,
          flag: country.flag,
          detail: null,
        })),
    }));
}

/** The alliances as lists: the map shows the chosen one's members, or everyone's while none is chosen. */
export function allianceSections(
  alliances: ReturnType<typeof publicAlliances>,
  chosenId: string | null
): RelationSection[] {
  return alliances.map(({ id, name, members }) => ({
    key: id,
    title: name,
    rows: members,
    highlighted: chosenId === null || chosenId === id,
  }));
}

export function embassyRows(embassies: EmbassyView[]): {
  abroad: RelationRow[];
  hosted: RelationRow[];
} {
  const rowsAs = (role: EmbassyView["role"]) =>
    embassies
      .filter((embassy) => embassy.role === role && embassy.status !== "closed")
      .map(({ id, countryId, country, countryFlag }) => ({
        key: id,
        countryId,
        featureId: null,
        name: country,
        flag: countryFlag,
        detail: null,
      }));
  return { abroad: rowsAs("guest"), hosted: rowsAs("host") };
}

/** What to highlight for the rows, each nation once. */
export function highlightTargets(rows: RelationRow[]): RelationTargets {
  const countryIds = new Set<string>();
  const featureIds = new Set<string>();
  for (const { countryId, featureId } of rows) {
    if (countryId) countryIds.add(countryId);
    else if (featureId) featureIds.add(featureId);
  }
  return { countryIds: [...countryIds], featureIds: [...featureIds] };
}

/** The nations, and the territories, that the map's political features draw. */
export function mappedIds(political: Feature[]): Set<string> {
  return new Set(
    political.flatMap(({ properties }) =>
      [properties?._countryId, properties?._id].filter((id): id is string => Boolean(id))
    )
  );
}

/**
 * The points the camera fits for a group: the nation's outline and the centres of what is highlighted. Nations that
 * aren't on the map are left out, and with the nation itself not on it there is nothing to fit.
 */
export function pointsToFit(
  nation: Pick<CardNation, "featureId" | "countryId" | "centroidLng" | "centroidLat">,
  { countryIds, featureIds }: RelationTargets,
  political: Feature[]
): { outline: [number, number][]; centres: [number, number][] } {
  const own = political.filter(({ properties }) =>
    nation.countryId
      ? properties?._countryId === nation.countryId
      : properties?._id === nation.featureId
  );
  const outline = own.flatMap(pointsOf).map(([lng, lat]): [number, number] => [lng!, lat!]);
  if (outline.length === 0 && (nation.centroidLng || nation.centroidLat)) {
    outline.push([nation.centroidLng, nation.centroidLat]);
  }
  if (outline.length === 0) return { outline, centres: [] };

  const centres = political.flatMap(({ properties }): [number, number][] => {
    const isTarget =
      countryIds.includes(properties?._countryId) || featureIds.includes(properties?._id);
    // 0,0 stands for a place that isn't known
    if (!isTarget || !(properties?._centroidLng || properties?._centroidLat)) return [];
    return [[properties._centroidLng, properties._centroidLat]];
  });
  return { outline, centres };
}
