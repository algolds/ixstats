"use client";

import { useState } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { useDecodedMapLayers } from "~/hooks/useMapLayerData";
import { useNotify } from "~/hooks/useNotify";
import {
  INITIAL_TRANSFORM_DRAFT,
  applyValuesToDraft,
  extractSelectedNations,
  findOverlappingNeighbor,
  isIdentityTransform,
  parseTransformDraft,
  resetTransformDraftValues,
  transformGhostItems,
  type TransformDraft,
  type TransformValues,
} from "~/lib/maps/editor/drawing/transform";
import { api } from "~/trpc/react";
import { invalidateMapViews } from "../hooks/state/geo-invalidation";
import { useTransformOverlay } from "../hooks/useTransformOverlay";
import {
  TransformBar,
  type LiveTransformChannel,
  type LiveTransformListener,
} from "./TransformBar";

const POLITICAL_ONLY = ["political"] as const;
const UNDO_DEPTH = 100;

interface LiveChannelInternal extends LiveTransformChannel {
  emit: (values: TransformValues | null) => void;
}

function createLiveChannel(): LiveChannelInternal {
  const listeners = new Set<LiveTransformListener>();
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    emit(values) {
      for (const listener of listeners) listener(values);
    },
  };
}

interface UseEditorTransformOptions {
  map: MapLibreMap | null | undefined;
  realm: string | undefined;
  canEditCoastline?: boolean;
  draft: TransformDraft;
  onDraftChange: (next: TransformDraft) => void;
  onClearSketch: () => void;
  onCancel?: () => void;
  onMapChanged: () => void;
}

/**
 * Manages on-map Transform state: selected nations, live ghost + handles via `useTransformOverlay`,
 * local undo stack, live number fields in `TransformBar`, and applying via `geoEditor.transformArea`.
 */
export function useEditorTransform({
  map,
  realm,
  canEditCoastline = true,
  draft,
  onDraftChange,
  onClearSketch,
  onCancel,
  onMapChanged,
}: UseEditorTransformOptions) {
  const notify = useNotify();
  const utils = api.useUtils();
  const [transforming, setTransforming] = useState(false);
  const [past, setPast] = useState<TransformDraft[]>([]);
  const [liveChannel] = useState(createLiveChannel);

  const active = transforming;
  const visible = transforming;
  const { layers } = useDecodedMapLayers({ layers: POLITICAL_ONLY, realm, enabled: visible });
  const political = layers?.political;

  const values = parseTransformDraft(draft);
  const selectedItems = extractSelectedNations(political, draft.selected);
  const ghost = transformGhostItems(selectedItems, values);
  const outOfBounds = ghost?.outOfBounds ?? false;
  const overlapName =
    visible && !draft.allowOverlap && !isIdentityTransform(values) && ghost
      ? findOverlappingNeighbor(ghost.items, political, draft.selected)
      : null;

  const pushDraft = (next: TransformDraft) => {
    setPast((prev) => [...prev, draft].slice(-UNDO_DEPTH));
    onDraftChange(next);
  };

  const toggleNation = (featureId: string) => {
    const selected = draft.selected.includes(featureId)
      ? draft.selected.filter((id) => id !== featureId)
      : [...draft.selected, featureId];
    pushDraft({ ...draft, selected });
  };

  const commitValues = (next: TransformValues) => pushDraft(applyValuesToDraft(draft, next));
  const reset = () => pushDraft(resetTransformDraftValues(draft));
  const undo = () => {
    const prev = past.at(-1);
    if (!prev) return;
    setPast((p) => p.slice(0, -1));
    onDraftChange(prev);
  };

  const start = (preselectFeatureId?: string | null) => {
    onClearSketch();
    if (preselectFeatureId && draft.selected.length === 0) {
      onDraftChange({ ...draft, selected: [preselectFeatureId] });
    }
    setTransforming(true);
  };

  const cancel = () => {
    setTransforming(false);
    setPast([]);
    liveChannel.emit(null);
    onCancel?.();
  };

  const stepBack = () => {
    if (!isIdentityTransform(values)) reset();
    else cancel();
  };

  const mutation = api.geoEditor.transformArea.useMutation({
    onSuccess: (res) => {
      invalidateMapViews(utils, { list: true });
      void utils.geoEditor.mapHistory.invalidate();
      void utils.geoEditor.mapUndoState.invalidate();
      void utils.geoEditor.terrainUpdateStatus.invalidate();
      notify.success(
        `Transformed ${res.transformedNations} nation${res.transformedNations === 1 ? "" : "s"}`
      );
      onDraftChange(INITIAL_TRANSFORM_DRAFT);
      setPast([]);
      setTransforming(false);
      liveChannel.emit(null);
      onMapChanged();
    },
    onError: (err) => notify.error("Could not transform the nations", err.message),
  });

  const apply = () => {
    if (draft.selected.length === 0 || outOfBounds || mutation.isPending) return;
    mutation.mutate({
      realm,
      featureIds: draft.selected,
      translateLng: values.translateLng,
      translateLat: values.translateLat,
      rotateDeg: values.rotateDeg,
      scaleFactor: values.scaleFactor,
      includeLandAndTerrain: canEditCoastline && draft.includeLandAndTerrain,
      allowOverlap: draft.allowOverlap,
    });
  };

  useTransformOverlay({
    map,
    active,
    visible,
    political,
    selected: draft.selected,
    values,
    overlapping: !!overlapName && !draft.allowOverlap,
    allowOverlap: draft.allowOverlap,
    onToggleNation: toggleNation,
    onLiveChange: liveChannel.emit,
    onCommit: commitValues,
    onStepBack: stepBack,
    onApply: apply,
    onUndo: undo,
  });

  const bar = active ? (
    <TransformBar
      draft={draft}
      liveChannel={liveChannel}
      canUndo={past.length > 0}
      outOfBounds={outOfBounds}
      overlapName={overlapName}
      isPending={mutation.isPending}
      onDraftChange={onDraftChange}
      onUndo={undo}
      onReset={reset}
      onApply={apply}
      onCancel={cancel}
    />
  ) : null;

  return {
    active,
    start,
    cancel,
    bar,
  };
}
