"use client";

import { Map as MapIcon } from "iconoir-react";
import { UnifiedCountryFlag } from "~/components/shared/flags/UnifiedCountryFlag";
import { FacetList, FacetListSection, FacetRow } from "~/components/ui/facet-list";
import { SegmentedControl } from "~/components/ui/segmented-control";
import type { RelationsGroup } from "~/lib/maps/country-card-state";
import {
  RELATION_COLORS,
  type RelationRow,
  type RelationSection,
} from "~/lib/maps/relation-groups";
import { useRelationRows } from "../hooks/useRelationRows";
import { CardSection } from "./Facts";
import { PageState } from "./PageState";
import type { CardPageProps } from "./pages";

const GROUPS: Record<RelationsGroup, { label: string; subject: string; empty: string }> = {
  borders: { label: "Borders", subject: "land borders", empty: "No land borders." },
  domains: { label: "Domains", subject: "domains", empty: "No domains." },
  alliances: { label: "Alliances", subject: "alliances", empty: "No public alliances." },
  embassies: { label: "Embassies", subject: "embassies", empty: "No embassies yet." },
};
const GROUP_ORDER: RelationsGroup[] = ["borders", "domains", "alliances", "embassies"];

/** The colour a group's nations have on the map. */
function MapMarker({ group }: { group: RelationsGroup }) {
  return (
    <span
      data-slot="map-marker"
      className="block size-2.5 shrink-0 rounded-full"
      style={{ backgroundColor: RELATION_COLORS[group] }}
    />
  );
}

/** Marker and flag, both told by the name beside them. Each keeps its place when missing, so the names line up. */
function RowLead({ row, group }: { row: RelationRow; group: RelationsGroup | null }) {
  return (
    <span aria-hidden className="flex items-center gap-2">
      <span className="w-2.5">{group && <MapMarker group={group} />}</span>
      <span className="pointer-events-none flex w-7 justify-center">
        {row.flag && (
          <UnifiedCountryFlag
            countryName={row.name}
            flagUrl={row.flag}
            size="sm"
            showPlaceholder={false}
            showTooltip={false}
          />
        )}
      </span>
    </span>
  );
}

/** Says that an alliance can be shown on its own; its row's check takes the same place once it is. */
const AllianceCue = () => (
  <MapIcon
    aria-hidden
    data-slot="alliance-cue"
    className="text-label-secondary -mr-7 size-4 shrink-0"
  />
);

/** The Relations page: one group of nations at a time, which the map highlights in the group's colour. */
export function RelationsPage({ view, dispatch, onVisit, mappedIds }: CardPageProps) {
  const { group, allianceId } = view;
  const { sections, loading, error, retry, domainsTitle } = useRelationRows(view);
  const { subject, empty } = GROUPS[group];

  const nationRows = ({ rows, highlighted }: RelationSection) =>
    rows.map((row) => {
      const isOnMap = mappedIds?.has(row.countryId ?? row.featureId ?? "");
      return (
        <FacetRow
          key={row.key}
          leading={<RowLead row={row} group={highlighted && isOnMap ? group : null} />}
          title={row.name}
          subtitle={group === "domains" && row.detail}
          trailing={group === "borders" && row.detail}
          onClick={() =>
            onVisit({
              featureId: row.featureId ?? "",
              countryId: row.countryId,
              displayName: row.name,
            })
          }
        />
      );
    });

  const allianceList = (section: RelationSection) => {
    const { key, title, rows } = section;
    const isChosen = key === allianceId;
    return (
      <FacetListSection key={key} aria-label={title}>
        <FacetRow
          title={
            <>
              {title}
              <span className="sr-only">(show only its members on the map)</span>
            </>
          }
          subtitle={rows.length === 0 && "No other members"}
          trailing={!isChosen && <AllianceCue />}
          accessory="check"
          selected={isChosen}
          onClick={() => dispatch({ type: "pickAlliance", allianceId: isChosen ? null : key })}
        />
        {nationRows(section)}
      </FacetListSection>
    );
  };
  const nationList = (section: RelationSection) => (
    <CardSection key={section.key} title={section.title}>
      <FacetList>
        <FacetListSection aria-label={section.title}>{nationRows(section)}</FacetListSection>
      </FacetList>
    </CardSection>
  );

  return (
    <div className="space-y-5">
      <SegmentedControl
        aria-label="Relations"
        size="sm"
        fullWidth
        itemClassName="px-1"
        value={group}
        onValueChange={(next) => dispatch({ type: "setGroup", group: next })}
        options={GROUP_ORDER.map((value) => ({
          value,
          label: value === "domains" ? domainsTitle : GROUPS[value].label,
        }))}
      />
      <PageState loading={loading} error={error} subject={subject} onRetry={retry}>
        {sections.length === 0 && <p className="text-body text-label-secondary">{empty}</p>}
        {sections.map(group === "alliances" ? allianceList : nationList)}
      </PageState>
    </div>
  );
}
