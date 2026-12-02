"use client";

import { useState } from "react";
import { Text } from "iconoir-react";
import { Button } from "~/components/ui/button";
import { SegmentedControl } from "~/components/ui/segmented-control";
import { useMapRealm } from "~/components/maps/core/MapRealmContext";
import { AutoMatchReviewDialog } from "../components/AutoMatchReviewDialog";
import { FacetList, FacetListSection, FacetRow } from "~/components/ui/facet-list";
import { api } from "~/trpc/react";
import {
  factMismatchAttention,
  noteAttention,
  realmAttention,
  requestAttention,
  type AttentionItem,
} from "~/lib/maps/editor/attention";
import {
  NATION_SORTS,
  nationStatsLine,
  sortNations,
  splitNations,
  type NationSort,
} from "~/lib/maps/editor/outline-model";
import type { SelectedCountry } from "~/components/maps/core/IxWorldMap";
import type { MapEditorOverlayReturnState } from "../hooks/useMapEditorOverlayState";
import { AttentionList } from "./AttentionList";
import { OutlineSection } from "./OutlineSection";
import { outlineHoverHandlers, outlineRowId, type OutlineHover } from "./outline-hover";

/** A nation row: the map feature plus the country's stats (absent for unclaimed shapes) */
type Nation = SelectedCountry & {
  isClaimed: boolean;
  areaSqKm?: number | null;
  population?: number | null;
  regionCount?: number;
};

interface RealmOutlineProps {
  state: MapEditorOverlayReturnState;
  filter: string;
  /** The realm whose own labels (oceans, seas) are listed; null where the viewer cannot edit them */
  labelsRealm: string | null;
  /** The realm whose admin attention items (requests, notes, fact mismatches) are listed, including Ixnay */
  notesRealm?: string | null;
  onSelectNation: (nation: SelectedCountry) => void;
  onFlyTo: (lng: number, lat: number) => void;
  onSelectLabel: (id: string) => void;
  onSelectRequest: (id: string) => void;
  onSelectNote?: () => void;
  onHover?: OutlineHover;
}

const Swatch = ({ colour }: { colour: string }) => (
  <span className="h-3 w-3 shrink-0 rounded-xs" style={{ backgroundColor: colour }} aria-hidden />
);

function NationRows({
  nations,
  kind,
  selectedId,
  onSelect,
}: {
  nations: Nation[];
  kind: "nation" | "feature";
  selectedId: string | undefined;
  onSelect: (n: Nation) => void;
}) {
  return nations.map((n) => (
    <FacetRow
      key={n.featureId}
      id={outlineRowId({ kind, featureId: n.featureId })}
      leading={<Swatch colour={n.fillColor} />}
      title={n.displayName}
      subtitle={
        n.isClaimed
          ? nationStatsLine({
              areaSqKm: n.areaSqKm ?? null,
              regionCount: n.regionCount ?? 0,
              population: n.population ?? null,
            })
          : undefined
      }
      accessory="chevron"
      selected={n.featureId === selectedId}
      selectionStyle="tint"
      onClick={() => onSelect(n)}
    />
  ));
}

function RealmLabels({
  realm,
  filter,
  onFlyTo,
  onSelectLabel,
}: {
  realm: string;
  filter: string;
  onFlyTo: RealmOutlineProps["onFlyTo"];
  onSelectLabel: (id: string) => void;
}) {
  const { data: labels = [] } = api.geoFeatures.listRealmLabels.useQuery({ realm });
  const shown = labels.filter(
    (l) => !filter || l.text.toLowerCase().includes(filter.toLowerCase())
  );
  if (shown.length === 0) return null;
  return (
    <OutlineSection id="realm-labels" title="Labels" count={shown.length}>
      <FacetListSection variant="plain" aria-label="Labels">
        {shown.map((label) => {
          const [lng, lat] = label.coordinates as [number, number];
          return (
            <FacetRow
              key={label.id}
              leading={<Text className="text-label-secondary h-4 w-4" aria-hidden />}
              title={label.text}
              onClick={() => {
                onSelectLabel(label.id);
                onFlyTo(lng, lat);
              }}
            />
          );
        })}
      </FacetListSection>
    </OutlineSection>
  );
}

/** Bulk linking: match unlinked shapes to nations by name (reviewed first), and resync linked nations. */
function LinkingActions({ state }: { state: MapEditorOverlayReturnState }) {
  const realm = useMapRealm();
  const [reviewOpen, setReviewOpen] = useState(false);
  const { autoMatchMutation, syncMutation } = state;
  return (
    <div className="flex flex-wrap gap-2 pt-1">
      <Button
        variant="outline"
        size="xs"
        onClick={() => setReviewOpen(true)}
        disabled={autoMatchMutation.isPending}
      >
        Match shapes to nations by name
      </Button>
      <Button
        variant="ghost"
        size="xs"
        onClick={() => syncMutation.mutate({ action: "sync_all", realm })}
        disabled={syncMutation.isPending}
      >
        Sync linked nations
      </Button>
      {reviewOpen && (
        <AutoMatchReviewDialog
          realm={realm}
          open={reviewOpen}
          onOpenChange={setReviewOpen}
          isLinking={autoMatchMutation.isPending}
          onLink={(matches) =>
            autoMatchMutation.mutate({ action: "apply_matches", realm, matches })
          }
        />
      )}
    </div>
  );
}

/** The realm's pending player requests, for its map editors only. */
function useRealmRequests(realm: string | null) {
  const { data = [] } = api.geoEditor.realmEditQueue.useQuery(
    { realm: realm ?? undefined },
    { enabled: !!realm }
  );
  return realm ? data : [];
}

/** Stated-vs-measured fact mismatches when the realm is in "players state their own" mode (Batch 5). */
function useRealmFactMismatches(realm: string | null) {
  const { data } = api.geoEditor.realmSyncOverview.useQuery(
    { realm: realm ?? undefined },
    { enabled: !!realm }
  );
  return realm ? (data?.mismatches ?? []) : [];
}

/** Open realm-admin-only pinned map notes (Batch 6). */
function useRealmMapNotes(realm: string | null) {
  const { data = [] } = api.geoEditor.listMapNotes.useQuery(
    { realm: realm ?? undefined, includeResolved: false },
    { enabled: !!realm }
  );
  return realm ? data : [];
}

/** The outline's top level: what needs attention, the realm's nations and unclaimed shapes, and its labels. */
export function RealmOutline(props: RealmOutlineProps) {
  const {
    state,
    filter,
    labelsRealm,
    notesRealm,
    onSelectNation,
    onFlyTo,
    onSelectLabel,
    onSelectRequest,
    onSelectNote,
    onHover,
  } = props;
  const adminRealm = notesRealm ?? labelsRealm;
  const [sort, setSort] = useState<NationSort>("name");
  const nations: Nation[] = state.featureList ?? [];
  const { claimed, unclaimed } = splitNations(nations, filter);
  const attention = [
    ...requestAttention(useRealmRequests(adminRealm)),
    ...noteAttention(useRealmMapNotes(adminRealm)),
    ...realmAttention(state.validationData),
    ...factMismatchAttention(useRealmFactMismatches(adminRealm)),
  ];
  const nationFor = (item: AttentionItem) =>
    nations.find(
      (n) => n.featureId === item.featureId || (!!item.countryId && n.countryId === item.countryId)
    );
  const issueCount = (n: Nation) =>
    attention.filter(
      (item) =>
        item.featureId === n.featureId || (!!item.countryId && item.countryId === n.countryId)
    ).length;
  const selectedId = state.mapSelectedCountry?.featureId;

  return (
    <FacetList variant="plain" className="py-2" {...outlineHoverHandlers(onHover)}>
      <AttentionList
        items={attention}
        canSelect={(item) => !!item.requestId || !!item.noteId || !!nationFor(item)}
        onSelect={(item) => {
          if (item.requestId) return onSelectRequest(item.requestId);
          if (item.noteId) {
            if (item.coordinates) onFlyTo(item.coordinates[0], item.coordinates[1]);
            const nation = nationFor(item);
            if (nation) onSelectNation(nation);
            onSelectNote?.();
            return;
          }
          const nation = nationFor(item);
          if (nation) onSelectNation(nation);
        }}
        footer={<LinkingActions state={state} />}
      />
      {claimed.length > 0 && (
        <OutlineSection id="nations" title="Nations" count={claimed.length}>
          <div className="px-4 pb-2">
            <SegmentedControl
              aria-label="Sort nations"
              size="sm"
              fullWidth
              options={NATION_SORTS}
              value={sort}
              onValueChange={setSort}
            />
          </div>
          <FacetListSection variant="plain" aria-label="Nations">
            <NationRows
              nations={sortNations(claimed, sort, issueCount)}
              kind="nation"
              selectedId={selectedId}
              onSelect={onSelectNation}
            />
          </FacetListSection>
        </OutlineSection>
      )}
      {unclaimed.length > 0 && (
        <OutlineSection id="unclaimed" title="Unclaimed shapes" count={unclaimed.length}>
          <FacetListSection variant="plain" aria-label="Unclaimed shapes">
            <NationRows
              nations={unclaimed}
              kind="nation"
              selectedId={selectedId}
              onSelect={onSelectNation}
            />
          </FacetListSection>
        </OutlineSection>
      )}
      {claimed.length + unclaimed.length === 0 && (
        <p className="text-label-secondary text-footnote px-4 py-6">
          {filter
            ? "No nations match."
            : "This map has no shapes yet. Import borders from the menu."}
        </p>
      )}
      {labelsRealm && (
        <RealmLabels
          realm={labelsRealm}
          filter={filter}
          onFlyTo={onFlyTo}
          onSelectLabel={onSelectLabel}
        />
      )}
    </FacetList>
  );
}
