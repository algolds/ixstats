"use client";

import { useEffect, useState } from "react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { FacetMaterial } from "~/components/ui/facet";
import { Input } from "~/components/ui/input";
import {
  formatTransformNumber,
  isIdentityTransform,
  parseTransformDraft,
  type TransformDraft,
  type TransformValues,
} from "~/lib/maps/editor/drawing/transform";

export type LiveTransformListener = (values: TransformValues | null) => void;

export interface LiveTransformChannel {
  subscribe: (listener: LiveTransformListener) => () => void;
}

interface TransformBarProps {
  draft: TransformDraft;
  liveChannel: LiveTransformChannel;
  canUndo: boolean;
  outOfBounds: boolean;
  overlapName: string | null;
  isPending: boolean;
  onDraftChange: (next: TransformDraft) => void;
  onUndo: () => void;
  onReset: () => void;
  onOptions?: () => void;
  onApply: () => void;
  onCancel: () => void;
}

interface NumericFieldProps {
  label: string;
  ariaLabel: string;
  value: string;
  step: string;
  min?: string;
  max?: string;
  onChange: (value: string) => void;
  onEnter: () => void;
}

function BarNumberField({
  label,
  ariaLabel,
  value,
  step,
  min,
  max,
  onChange,
  onEnter,
}: NumericFieldProps) {
  return (
    <label className="flex items-center gap-1">
      <span className="text-caption-1 text-label-secondary whitespace-nowrap">{label}</span>
      <Input
        type="number"
        aria-label={ariaLabel}
        step={step}
        min={min}
        max={max}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            onEnter();
          }
        }}
        className="text-caption-1 h-6 w-16 px-1.5 tabular-nums"
      />
    </label>
  );
}

/**
 * Top bar for on-map Transform mode: live number fields (synced at 60fps during ghost/handle drags
 * without re-rendering the editor shell), Undo, Reset, Options…, Apply and Cancel.
 */
export function TransformBar({
  draft,
  liveChannel,
  canUndo,
  outOfBounds,
  overlapName,
  isPending,
  onDraftChange,
  onUndo,
  onReset,
  onOptions,
  onApply,
  onCancel,
}: TransformBarProps) {
  const [live, setLive] = useState<TransformValues | null>(null);

  useEffect(() => liveChannel.subscribe(setLive), [liveChannel]);

  const count = draft.selected.length;
  const committed = parseTransformDraft(draft);
  const shownValues = live ?? committed;
  const isIdentity = isIdentityTransform(shownValues);
  const canApply = count > 0 && !outOfBounds && !isPending;

  const lngValue = live ? formatTransformNumber(live.translateLng, 2) : draft.translateLng;
  const latValue = live ? formatTransformNumber(live.translateLat, 2) : draft.translateLat;
  const rotValue = live ? formatTransformNumber(live.rotateDeg, 1) : draft.rotateDeg;
  const scaleValue = live ? formatTransformNumber(live.scaleFactor * 100, 1) : draft.scalePct;

  const submitIfReady = () => {
    if (canApply) onApply();
  };

  return (
    <FacetMaterial
      layer="chrome"
      role="status"
      aria-label="Transform nations"
      className="facet-chrome-subtle border-separator pointer-events-auto flex flex-wrap items-center gap-2 border-b px-3 py-1.5"
    >
      <Badge variant="secondary">Transform</Badge>
      <span className="text-footnote text-label font-medium whitespace-nowrap">
        {count === 0 ? "Click nations on the map" : `${count} nation${count === 1 ? "" : "s"}`}
      </span>

      <div className="flex flex-wrap items-center gap-2">
        <BarNumberField
          label="E/W °"
          ariaLabel="Move East/West (°)"
          step="0.5"
          value={lngValue}
          onChange={(translateLng) => onDraftChange({ ...draft, translateLng })}
          onEnter={submitIfReady}
        />
        <BarNumberField
          label="N/S °"
          ariaLabel="Move North/South (°)"
          step="0.5"
          value={latValue}
          onChange={(translateLat) => onDraftChange({ ...draft, translateLat })}
          onEnter={submitIfReady}
        />
        <BarNumberField
          label="Rotate °"
          ariaLabel="Rotate (°)"
          step="1"
          value={rotValue}
          onChange={(rotateDeg) => onDraftChange({ ...draft, rotateDeg })}
          onEnter={submitIfReady}
        />
        <BarNumberField
          label="Scale %"
          ariaLabel="Scale (%)"
          step="5"
          min="25"
          max="400"
          value={scaleValue}
          onChange={(scalePct) => onDraftChange({ ...draft, scalePct })}
          onEnter={submitIfReady}
        />
      </div>

      {outOfBounds && (
        <span role="alert" className="text-caption-1 text-destructive">
          Borders would cross ±85° latitude.
        </span>
      )}
      {!outOfBounds && overlapName && !draft.allowOverlap && (
        <span role="alert" className="text-caption-1 text-destructive">
          Overlaps {overlapName}. Move away or allow overlap in the inspector.
        </span>
      )}

      <div className="ml-auto flex items-center gap-1.5">
        <Button variant="ghost" size="xs" disabled={!canUndo} onClick={onUndo}>
          Undo
        </Button>
        <Button variant="ghost" size="xs" disabled={isIdentity} onClick={onReset}>
          Reset
        </Button>
        {onOptions && (
          <Button variant="secondary" size="xs" onClick={onOptions}>
            Options…
          </Button>
        )}
        <Button variant="default" size="xs" disabled={!canApply} onClick={onApply}>
          {isPending ? "Applying…" : "Apply"}
        </Button>
        <Button variant="ghost" size="xs" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </FacetMaterial>
  );
}
