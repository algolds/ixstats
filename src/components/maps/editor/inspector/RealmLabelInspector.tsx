"use client";

import { useState } from "react";
import { Text } from "iconoir-react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { SegmentedControl } from "~/components/ui/segmented-control";
import { OptionSelect } from "~/components/maps/shared/OptionSelect";
import { useNotify } from "~/hooks/useNotify";
import { api } from "~/trpc/react";
import {
  REALM_LABEL_DEFAULT_RANK,
  REALM_LABEL_RANK_NAMES,
  REALM_LABEL_RANKS,
  REALM_LABEL_TYPE_NAMES,
  REALM_LABEL_TYPES,
  type RealmLabelRank,
  type RealmLabelType,
} from "~/lib/maps/realm-labels";
import { confirmEditorAction } from "../components/EditorConfirmDialog";
import { InlineTextField } from "./InlineTextField";
import { InspectorHeader } from "./InspectorHeader";

export type LabelFocus = { kind: "new" } | { kind: "label"; id: string };

const TYPE_OPTIONS = REALM_LABEL_TYPES.map((t) => ({ value: t, label: REALM_LABEL_TYPE_NAMES[t] }));
const RANK_OPTIONS = REALM_LABEL_RANKS.map((r) => ({ value: r, label: REALM_LABEL_RANK_NAMES[r] }));

interface RealmLabelInspectorProps {
  realm: string;
  focus: LabelFocus;
  /** The map's centre, rounded, where a new label goes and where Move here moves one */
  centre: () => [number, number] | null;
  onDone: (focus: LabelFocus | null) => void;
}

function useLabelMutations(onSettled: () => void) {
  const notify = useNotify();
  const utils = api.useUtils();
  const refresh = () => {
    void utils.geoFeatures.listRealmLabels.invalidate();
    void utils.geoFeatures.getAllMapLabels.invalidate();
    onSettled();
  };
  const onError = (error: { message: string }) => notify.error("Could not save the label", error.message);
  return {
    create: api.geoFeatures.createRealmLabel.useMutation({ onSuccess: refresh, onError }),
    update: api.geoFeatures.updateRealmLabel.useMutation({ onSuccess: refresh, onError }),
    remove: api.geoFeatures.deleteRealmLabel.useMutation({ onSuccess: refresh, onError }),
  };
}

function KindFields({
  type,
  rank,
  onType,
  onRank,
}: {
  type: RealmLabelType;
  rank: RealmLabelRank;
  onType: (t: RealmLabelType) => void;
  onRank: (r: RealmLabelRank) => void;
}) {
  return (
    <>
      <div className="space-y-1">
        <Label className="text-subhead">Kind</Label>
        <OptionSelect aria-label="Kind" value={type} options={TYPE_OPTIONS} onValueChange={onType} />
      </div>
      <div className="space-y-1">
        <Label className="text-subhead">Shows from</Label>
        <SegmentedControl
          aria-label="Shows from"
          size="sm"
          options={RANK_OPTIONS}
          value={rank}
          onValueChange={onRank}
        />
      </div>
    </>
  );
}

function NewLabel({ realm, centre, onDone }: Omit<RealmLabelInspectorProps, "focus">) {
  const [text, setText] = useState("");
  const [type, setType] = useState<RealmLabelType>("ocean");
  const [rank, setRank] = useState<RealmLabelRank>(REALM_LABEL_DEFAULT_RANK.ocean);
  const { create } = useLabelMutations(() => onDone(null));
  const add = () => {
    const coordinates = centre();
    if (coordinates && text.trim()) create.mutate({ realm, text: text.trim(), labelType: type, coordinates, rank });
  };
  return (
    <div>
      <InspectorHeader
        icon={<Text className="h-4 w-4" />}
        title="New label"
        kind="Realm label"
        onClose={() => onDone(null)}
      />
      <div className="space-y-3 p-3">
        <div className="space-y-1">
          <Label htmlFor="new-label-text" className="text-subhead">
            Text
          </Label>
          <Input
            id="new-label-text"
            value={text}
            placeholder="Mare Nostrum"
            onChange={(e) => setText(e.target.value)}
          />
        </div>
        <KindFields
          type={type}
          rank={rank}
          onType={(t) => {
            setType(t);
            setRank(REALM_LABEL_DEFAULT_RANK[t]);
          }}
          onRank={setRank}
        />
        <p className="text-footnote text-label-secondary">
          It goes at the centre of the map; move the map first to place it.
        </p>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => onDone(null)}>
            Cancel
          </Button>
          <Button onClick={add} disabled={!text.trim() || create.isPending}>
            Add
          </Button>
        </div>
      </div>
    </div>
  );
}

function ExistingLabel({ realm, id, centre, onDone }: Omit<RealmLabelInspectorProps, "focus"> & { id: string }) {
  const { data: labels = [] } = api.geoFeatures.listRealmLabels.useQuery({ realm });
  const { update, remove } = useLabelMutations(() => undefined);
  const label = labels.find((l) => l.id === id);
  const header = (
    <InspectorHeader
      icon={<Text className="h-4 w-4" />}
      title={label?.text ?? "Label"}
      kind="Realm label"
      onClose={() => onDone(null)}
    />
  );
  if (!label) {
    return (
      <div>
        {header}
        <p className="text-footnote text-label-secondary p-3">Loading the label.</p>
      </div>
    );
  }
  const type = label.labelType as RealmLabelType;
  const save = (patch: {
    text?: string;
    labelType?: RealmLabelType;
    rank?: RealmLabelRank;
    coordinates?: [number, number];
  }) => update.mutateAsync({ realm, labelId: id, ...patch });
  const del = async () => {
    if (
      await confirmEditorAction({
        title: `Delete “${label.text}”?`,
        confirmLabel: "Delete",
        destructive: true,
      })
    ) {
      remove.mutate({ realm, labelId: id });
      onDone(null);
    }
  };
  return (
    <div>
      {header}
      <div className="space-y-3 p-3">
        <InlineTextField
          key={label.text}
          label="Text"
          value={label.text}
          onCommit={(text) => (text ? save({ text }) : undefined)}
        />
        <KindFields
          type={type}
          rank={label.rank}
          onType={(labelType) => void save({ labelType })}
          onRank={(rank) => void save({ rank })}
        />
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              const coordinates = centre();
              if (coordinates) void save({ coordinates });
            }}
          >
            Move to map centre
          </Button>
          <Button variant="destructive" size="sm" onClick={() => void del()}>
            Delete
          </Button>
        </div>
      </div>
    </div>
  );
}

/** A realm label (ocean, sea, region, continent): adding one, or editing the one picked in the outline. */
export function RealmLabelInspector(props: RealmLabelInspectorProps) {
  return props.focus.kind === "new" ? (
    <NewLabel {...props} />
  ) : (
    <ExistingLabel key={props.focus.id} {...props} id={props.focus.id} />
  );
}
