"use client";

import { useState } from "react";
import { Text } from "iconoir-react";
import { Button } from "~/components/ui/button";
import { useMapRealm } from "~/components/maps/core/MapRealmContext";
import { AutoMatchReviewDialog } from "../components/AutoMatchReviewDialog";
import { FacetList, FacetListSection, FacetRow } from "~/components/ui/facet-list";
import { api } from "~/trpc/react";
import { realmAttention, requestAttention, type AttentionItem } from "~/lib/maps/editor/attention";
import { splitNations } from "~/lib/maps/editor/outline-model";
import type { SelectedCountry } from "~/components/maps/core/IxWorldMap";
import type { MapEditorOverlayReturnState } from "../hooks/useMapEditorOverlayState";
import { AttentionList } from "./AttentionList";

type Nation = SelectedCountry & { isClaimed: boolean };

interface RealmOutlineProps {
  state: MapEditorOverlayReturnState;
  filter: string;
  /** The realm whose own labels (oceans, seas) are listed; null where the viewer cannot edit them */
  labelsRealm: string | null;
  onSelectNation: (nation: SelectedCountry) => void;
  onFlyTo: (lng: number, lat: number) => void;
  onSelectLabel: (id: string) => void;
  onSelectRequest: (id: string) => void;
}

const Swatch = ({ colour }: { colour: string }) => (
  <span className="h-3 w-3 shrink-0 rounded-xs" style={{ backgroundColor: colour }} aria-hidden />
);

function NationRows({ nations, onSelect }: { nations: Nation[]; onSelect: (n: Nation) => void }) {
  return nations.map((n) => (
    <FacetRow
      key={n.featureId}
      leading={<Swatch colour={n.fillColor} />}
      title={n.displayName}
      accessory="chevron"
      onClick={() => onSelect(n)}
    />
  ));
}

function RealmLabels({ realm, filter, onFlyTo, onSelectLabel }: {
  realm: string;
  filter: string;
  onFlyTo: RealmOutlineProps["onFlyTo"];
  onSelectLabel: (id: string) => void;
}) {
  const { data: labels = [] } = api.geoFeatures.listRealmLabels.useQuery({ realm });
  const shown = labels.filter((l) => !filter || l.text.toLowerCase().includes(filter.toLowerCase()));
  if (shown.length === 0) return null;
  return (
    <FacetListSection variant="plain" header="Labels">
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
  );
}

/** Bulk linking: match unlinked shapes to nations by name (reviewed first), and resync linked nations. */
function LinkingActions({ state }: { state: MapEditorOverlayReturnState }) {
  const realm = useMapRealm();
  const [reviewOpen, setReviewOpen] = useState(false);
  const { autoMatchMutation, syncMutation } = state;
  return (
    <div className="flex flex-wrap gap-2 pt-1">
      <Button variant="outline" size="xs" onClick={() => setReviewOpen(true)} disabled={autoMatchMutation.isPending}>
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
          onLink={(matches) => autoMatchMutation.mutate({ action: "apply_matches", realm, matches })}
        />
      )}
    </div>
  );
}

/** The outline's top level: what needs attention, the realm's nations and unclaimed shapes, and its labels. */
/** The realm's pending player requests, for its map editors only. */
function useRealmRequests(realm: string | null) {
  const { data = [] } = api.geoEditor.realmEditQueue.useQuery({ realm: realm ?? undefined }, { enabled: !!realm });
  return realm ? data : [];
}

export function RealmOutline(props: RealmOutlineProps) {
  const { state, filter, labelsRealm, onSelectNation, onFlyTo, onSelectLabel, onSelectRequest } = props;
  const nations: Nation[] = state.featureList ?? [];
  const { claimed, unclaimed } = splitNations(nations, filter);
  const attention = [...requestAttention(useRealmRequests(labelsRealm)), ...realmAttention(state.validationData)];
  const nationFor = (item: AttentionItem) =>
    nations.find((n) => n.featureId === item.featureId || (!!item.countryId && n.countryId === item.countryId));

  return (
    <FacetList variant="plain" className="py-2">
      <AttentionList
        items={attention}
        canSelect={(item) => !!item.requestId || !!nationFor(item)}
        onSelect={(item) => {
          if (item.requestId) return onSelectRequest(item.requestId);
          const nation = nationFor(item);
          if (nation) onSelectNation(nation);
        }}
        footer={<LinkingActions state={state} />}
      />
      {claimed.length > 0 && (
        <FacetListSection variant="plain" header={`Nations · ${claimed.length}`}>
          <NationRows nations={claimed} onSelect={onSelectNation} />
        </FacetListSection>
      )}
      {unclaimed.length > 0 && (
        <FacetListSection variant="plain" header={`Unclaimed shapes · ${unclaimed.length}`}>
          <NationRows nations={unclaimed} onSelect={onSelectNation} />
        </FacetListSection>
      )}
      {claimed.length + unclaimed.length === 0 && (
        <p className="text-label-secondary text-footnote px-4 py-6">
          {filter ? "No nations match." : "This map has no shapes yet. Import borders from the menu."}
        </p>
      )}
      {labelsRealm && (
        <RealmLabels realm={labelsRealm} filter={filter} onFlyTo={onFlyTo} onSelectLabel={onSelectLabel} />
      )}
    </FacetList>
  );
}
