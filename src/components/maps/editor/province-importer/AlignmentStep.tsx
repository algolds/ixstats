"use client";

import { Button } from "~/components/ui/button";
import React, { memo } from "react";
import {
  MagicWand as Wand2,
  ArrowSeparate as Move,
  Refresh as RotateCw,
  ZoomIn,
  SystemRestart as Loader2,
  Check,
  Magnet,
} from "iconoir-react";
import type { useProvinceImporter } from "~/hooks/useProvinceImporter";
import type { AlignmentMode } from "~/lib/maps/province-importer/types";
import { Slider } from "~/components/ui/slider";
import { SegmentedControl } from "~/components/ui/segmented-control";

interface AlignmentStepProps {
  importer: ReturnType<typeof useProvinceImporter>;
}

const MODES: { key: AlignmentMode; label: string; icon: typeof Move }[] = [
  { key: "auto-align", label: "Automatic", icon: Wand2 },
  { key: "manual", label: "Manual", icon: Move },
];

type Importer = AlignmentStepProps["importer"];
type ManualTransform = Importer["manualTransform"];

interface ManualSlider {
  label: string;
  icon: typeof Move;
  min: number;
  max: number;
  step: number;
  minText: string;
  maxText: string;
  valueClass: string;
  format: (t: ManualTransform) => string;
  get: (t: ManualTransform) => number;
  set: (t: ManualTransform, v: number) => ManualTransform;
}

const DEGREE_CLASS = "text-label font-data font-medium tabular-nums";

const MANUAL_SLIDERS: ManualSlider[] = [
  {
    label: "Shift east/west",
    icon: Move,
    min: -5,
    max: 5,
    step: 0.01,
    minText: "-5°",
    maxText: "+5°",
    valueClass: DEGREE_CLASS,
    format: (t) => `${t.translate[0].toFixed(2)}°`,
    get: (t) => t.translate[0],
    set: (t, v) => ({ ...t, translate: [v, t.translate[1]] }),
  },
  {
    label: "Shift north/south",
    icon: Move,
    min: -5,
    max: 5,
    step: 0.01,
    minText: "-5°",
    maxText: "+5°",
    valueClass: DEGREE_CLASS,
    format: (t) => `${t.translate[1].toFixed(2)}°`,
    get: (t) => t.translate[1],
    set: (t, v) => ({ ...t, translate: [t.translate[0], v] }),
  },
  {
    label: "Rotation",
    icon: RotateCw,
    min: -45,
    max: 45,
    step: 0.5,
    minText: "-45°",
    maxText: "+45°",
    valueClass: DEGREE_CLASS,
    format: (t) => `${t.rotate.toFixed(1)}°`,
    get: (t) => t.rotate,
    set: (t, v) => ({ ...t, rotate: v }),
  },
  {
    label: "Scale",
    icon: ZoomIn,
    min: 0.5,
    max: 2,
    step: 0.01,
    minText: "0.5x",
    maxText: "2x",
    valueClass: "text-label font-medium tabular-nums",
    format: (t) => `${t.scale.toFixed(2)}x`,
    get: (t) => t.scale,
    set: (t, v) => ({ ...t, scale: v }),
  },
];

function ManualAdjustControls({ importer }: { importer: Importer }) {
  const transform = importer.manualTransform;
  return (
    <div className="space-y-3">
      {MANUAL_SLIDERS.map((slider) => (
        <div key={slider.label} className="space-y-2">
          <label className="text-label-secondary text-footnote flex items-center gap-2">
            <slider.icon className="h-3 w-3" /> {slider.label}
          </label>
          <Slider
            aria-label={slider.label}
            min={slider.min}
            max={slider.max}
            step={slider.step}
            value={[slider.get(transform)]}
            onValueChange={([v]) =>
              v !== undefined && importer.setManualTransform(slider.set(transform, v))
            }
            className="w-full py-2"
          />
          <div className="text-label-secondary text-footnote flex justify-between">
            <span>{slider.minText}</span>
            <span className={slider.valueClass}>{slider.format(transform)}</span>
            <span>{slider.maxText}</span>
          </div>
        </div>
      ))}

      <Button
        variant="outline"
        size="sm"
        className="w-full"
        onClick={() => importer.setManualTransform({ translate: [0, 0], rotate: 0, scale: 1 })}
      >
        Reset
      </Button>
    </div>
  );
}

export const AlignmentStep = memo(function AlignmentStep({ importer }: AlignmentStepProps) {
  const hasAlignment = !!importer.transform;

  return (
    <div className="space-y-4">
      <h3 className="text-label text-body font-medium">Align to the border</h3>

      {hasAlignment && (
        <div className="bg-green/15 rounded-control text-footnote text-green-ink flex items-center gap-2 px-3 py-2">
          <Check className="h-3.5 w-3.5 shrink-0" />
          Aligned
        </div>
      )}

      <SegmentedControl
        aria-label="Alignment mode"
        fullWidth
        size="sm"
        value={importer.alignmentMode}
        onValueChange={(v) => importer.setAlignmentMode(v as AlignmentMode)}
        options={MODES.map((m) => ({
          value: m.key,
          label: m.label,
          icon: <m.icon aria-hidden />,
        }))}
      />

      {importer.alignmentMode === "auto-align" && (
        <Button
          size="sm"
          className="w-full justify-center"
          onClick={importer.applyAutoAlignment}
          disabled={importer.isProcessing || !importer.countryBorder}
        >
          {importer.isProcessing ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Aligning…
            </>
          ) : (
            <>
              <Wand2 className="h-3.5 w-3.5" />
              {hasAlignment ? "Align again" : "Align"}
            </>
          )}
        </Button>
      )}

      {hasAlignment && (
        <Button
          size="sm"
          className="w-full justify-center"
          onClick={() => {
            importer.applySnapping();
          }}
          disabled={!importer.countryBorder || importer.isProcessing}
        >
          <Magnet className="h-3.5 w-3.5" />
          Snap to the border
        </Button>
      )}

      {importer.alignmentMode === "manual" && <ManualAdjustControls importer={importer} />}
    </div>
  );
});
