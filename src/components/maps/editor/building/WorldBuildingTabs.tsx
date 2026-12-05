"use client";

import { useRef, useState } from "react";
import { CursorPointer, EditPencil } from "iconoir-react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { Input } from "~/components/ui/input";
import { ValueSelect } from "~/components/ui/value-select";
import { useNotify } from "~/hooks/useNotify";
import { api } from "~/trpc/react";
import type { CoastlineOperation } from "~/lib/maps/editor/building-geom";
import { invalidateMapViews } from "../hooks/state/geo-invalidation";
import { sketchArea } from "~/lib/maps/editor/drawing/sketch";
import {
  INITIAL_TRANSFORM_DRAFT,
  isIdentityTransform,
  parseTransformDraft,
  resetTransformDraftValues,
  type TransformDraft,
} from "~/lib/maps/editor/drawing/transform";
import { useAutoApply } from "./useAutoApply";
import {
  INITIAL_BUILDING_DRAFTS,
  type NationShapeDraft,
  type SketchRequest,
  type TerrainAreaDraft,
} from "./building-types";

const COAST_OPS: readonly (readonly [CoastlineOperation, string])[] = [
  ["grow", "Grow land"],
  ["cut", "Cut land"],
  ["add-island", "Add island"],
  ["remove-island", "Remove island"],
];

function SketchTriggerRow({
  hasPoly,
  pointCount,
  idleLabel,
  redrawLabel,
  badgeText,
  disabled,
  onClick,
}: {
  hasPoly: boolean;
  pointCount: number;
  idleLabel: string;
  redrawLabel: string;
  badgeText: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2">
      <Button variant="secondary" disabled={disabled} onClick={onClick}>
        <EditPencil className="size-4" aria-hidden />
        {hasPoly ? `${redrawLabel} (${pointCount} points)` : idleLabel}
      </Button>
      {hasPoly && <Badge variant="secondary">{badgeText}</Badge>}
    </div>
  );
}

export function DrawNationTab({
  realm,
  autoApply,
  countries,
  sketchPoints,
  draft,
  onDraftChange,
  onStartSketch,
  onClearSketch,
  onDone,
}: {
  realm: string | undefined;
  autoApply?: boolean | number;
  countries: ReadonlyArray<{ id: string; name: string }>;
  sketchPoints: ReadonlyArray<[number, number]>;
  draft?: NationShapeDraft;
  onDraftChange?: (next: NationShapeDraft) => void;
  onStartSketch: (req: SketchRequest) => void;
  onClearSketch: () => void;
  onDone: () => void;
}) {
  const notify = useNotify();
  const utils = api.useUtils();
  const nameInputRef = useRef<HTMLInputElement>(null);
  const [localForm, setLocalForm] = useState<NationShapeDraft>(INITIAL_BUILDING_DRAFTS.nation);
  const form = draft ?? localForm;
  const setForm = (updater: (prev: NationShapeDraft) => NationShapeDraft) => {
    const next = updater(form);
    if (onDraftChange) onDraftChange(next);
    else setLocalForm(next);
  };

  const create = api.geoEditor.createNationShape.useMutation({
    onSuccess: (res) => {
      invalidateMapViews(utils, { list: true });
      void utils.geoEditor.mapHistory.invalidate();
      void utils.geoEditor.mapUndoState.invalidate();
      notify.success(`Created nation shape “${res.displayName ?? form.name}”`);
      setForm(() => INITIAL_BUILDING_DRAFTS.nation);
      onClearSketch();
      onDone();
    },
    onError: (err) => notify.error("Could not create nation shape", err.message),
  });

  const poly = sketchArea(sketchPoints);
  const submit = () => {
    if (!poly) return;
    if (!form.name.trim()) {
      notify.warning("Enter a nation name", "Give the new nation a name in the inspector before creating it.");
      nameInputRef.current?.focus();
      return;
    }
    create.mutate({
      realm,
      name: form.name.trim(),
      geometry: poly,
      fillColor: form.fillColor,
      snapToleranceDeg: form.snap ? 0.25 : 0,
      countryId: form.countryId || null,
    });
  };
  useAutoApply(autoApply, submit);
  const countryOptions: readonly (readonly [string, string])[] = [
    ["", "Unclaimed shape (link later)"],
    ...countries.map((c) => [c.id, c.name] as const),
  ];

  return (
    <div className="space-y-4">
      <SketchTriggerRow
        hasPoly={!!poly}
        pointCount={sketchPoints.length}
        idleLabel="Draw border on map"
        redrawLabel="Redraw"
        badgeText={`${sketchPoints.length} vertices ready`}
        onClick={() =>
          onStartSketch({ tab: "nation", kind: "polygon", label: "New nation border" })
        }
      />

      <Input
        ref={nameInputRef}
        aria-label="Nation shape name"
        placeholder="Nation name"
        value={form.name}
        onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
      />

      <div className="flex items-center justify-between gap-2">
        <label htmlFor="new-nation-color" className="text-footnote text-label-secondary">
          Map colour
        </label>
        <input
          id="new-nation-color"
          type="color"
          value={form.fillColor}
          onChange={(e) => setForm((prev) => ({ ...prev, fillColor: e.target.value }))}
          className="border-separator bg-surface h-7 w-10 cursor-pointer rounded-xs border p-0.5"
        />
      </div>

      <ValueSelect
        aria-label="Link to nation"
        value={form.countryId}
        onValueChange={(countryId) => setForm((prev) => ({ ...prev, countryId }))}
        options={countryOptions}
      />

      <label className="text-footnote text-label flex cursor-pointer items-center gap-2">
        <Checkbox
          checked={form.snap}
          onCheckedChange={(checked) => setForm((prev) => ({ ...prev, snap: checked === true }))}
        />
        Snap vertices to neighbour borders and coastline
      </label>

      <Button
        className="w-full"
        disabled={!poly || !form.name.trim() || create.isPending}
        onClick={submit}
      >
        {create.isPending ? "Creating…" : "Create nation shape"}
      </Button>
    </div>
  );
}

export function CoastlineTab({
  realm,
  autoApply,
  canEditCoastline = true,
  sketchPoints,
  initialOperation,
  onStartSketch,
  onClearSketch,
  onDone,
}: {
  realm: string | undefined;
  autoApply?: boolean | number;
  canEditCoastline?: boolean;
  sketchPoints: ReadonlyArray<[number, number]>;
  initialOperation?: CoastlineOperation;
  onStartSketch: (req: SketchRequest) => void;
  onClearSketch: () => void;
  onDone: () => void;
}) {
  const notify = useNotify();
  const utils = api.useUtils();
  const [operation, setOperation] = useState<CoastlineOperation>(initialOperation ?? "grow");

  const edit = api.geoEditor.editCoastline.useMutation({
    onSuccess: (res) => {
      invalidateMapViews(utils, { list: true });
      void utils.geoEditor.mapHistory.invalidate();
      void utils.geoEditor.mapUndoState.invalidate();
      void utils.geoEditor.terrainUpdateStatus.invalidate();
      notify.success(
        "Coastline updated",
        res.clippedNations > 0
          ? `Clipped ${res.clippedNations} nations and ${res.clippedRegions} regions. Terrain rebuild queued.`
          : "Terrain rebuild queued in the background."
      );
      onClearSketch();
      onDone();
    },
    onError: (err) => notify.error("Could not edit coastline", err.message),
  });

  const poly = sketchArea(sketchPoints);
  const submit = () => {
    if (poly && canEditCoastline) edit.mutate({ realm, operation, geometry: poly });
  };
  useAutoApply(autoApply, submit);

  return (
    <div className="space-y-4">
      <ValueSelect
        aria-label="Coastline operation"
        value={operation}
        onValueChange={(v) => setOperation(v as CoastlineOperation)}
        options={COAST_OPS}
      />

      <SketchTriggerRow
        hasPoly={!!poly}
        pointCount={sketchPoints.length}
        idleLabel="Draw coastline area on map"
        redrawLabel="Redraw"
        badgeText={`${sketchPoints.length} vertices`}
        disabled={!canEditCoastline}
        onClick={() =>
          onStartSketch({
            tab: "coastline",
            kind: "polygon",
            label: `Coastline (${operation})`,
            operation,
          })
        }
      />

      <p className="text-caption-1 text-label-secondary">
        {canEditCoastline
          ? "Cutting land or removing islands clips overlapping nations and regions automatically and queues a background terrain rebuild."
          : "Coastline and island edits require the Edit coastlines & islands permission from the realm founder."}
      </p>

      <Button
        className="w-full"
        disabled={!poly || edit.isPending || !canEditCoastline}
        onClick={submit}
      >
        {edit.isPending ? "Applying…" : "Apply coastline edit"}
      </Button>
    </div>
  );
}

export function TransformAreaTab({
  realm,
  canEditCoastline = true,
  nations,
  draft,
  onDraftChange,
  onStartTransform,
  onDone,
}: {
  realm: string | undefined;
  canEditCoastline?: boolean;
  nations: ReadonlyArray<{ featureId: string; displayName: string }>;
  draft?: TransformDraft;
  onDraftChange?: (next: TransformDraft) => void;
  onStartTransform?: () => void;
  onDone: () => void;
}) {
  const notify = useNotify();
  const utils = api.useUtils();
  const [localForm, setLocalForm] = useState<TransformDraft>(INITIAL_TRANSFORM_DRAFT);
  const form = draft ?? localForm;
  const setForm = (updater: (prev: TransformDraft) => TransformDraft) => {
    const next = updater(form);
    if (onDraftChange) onDraftChange(next);
    else setLocalForm(next);
  };

  const transform = api.geoEditor.transformArea.useMutation({
    onSuccess: (res) => {
      invalidateMapViews(utils, { list: true });
      void utils.geoEditor.mapHistory.invalidate();
      void utils.geoEditor.mapUndoState.invalidate();
      void utils.geoEditor.terrainUpdateStatus.invalidate();
      notify.success(
        `Transformed ${res.transformedNations} nation${res.transformedNations === 1 ? "" : "s"}`
      );
      setForm(() => INITIAL_TRANSFORM_DRAFT);
      onDone();
    },
    onError: (err) => notify.error("Could not transform area", err.message),
  });

  const toggle = (fid: string) =>
    setForm((prev) => ({
      ...prev,
      selected: prev.selected.includes(fid)
        ? prev.selected.filter((id) => id !== fid)
        : [...prev.selected, fid],
    }));

  const parsed = parseTransformDraft(form);
  const isIdentity = isIdentityTransform(parsed);

  return (
    <div className="space-y-4">
      {onStartTransform && (
        <div className="flex items-center justify-between gap-2">
          <Button variant="secondary" onClick={onStartTransform}>
            <CursorPointer className="size-4" aria-hidden />
            {form.selected.length > 0
              ? `Edit on map (${form.selected.length} selected)`
              : "Select & drag on map"}
          </Button>
          {form.selected.length > 0 && (
            <Badge variant="secondary">{form.selected.length} selected</Badge>
          )}
        </div>
      )}

      <p className="text-caption-1 text-label-secondary">
        Select a group of nations (e.g. a continent) on the map or below. All selected borders and
        regions transform around one shared pivot so shared borders stay watertight.
      </p>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="text-caption-1 text-label-secondary">
            Nations ({form.selected.length} selected)
          </span>
          {form.selected.length > 0 && (
            <Button
              variant="ghost"
              size="xs"
              onClick={() => setForm((prev) => ({ ...prev, selected: [] }))}
            >
              Clear selection
            </Button>
          )}
        </div>
        <div className="border-separator max-h-40 space-y-1 overflow-y-auto rounded-md border p-2">
          {nations.map((n) => (
            <label
              key={n.featureId}
              className="text-footnote text-label flex cursor-pointer items-center gap-2 py-0.5"
            >
              <Checkbox
                checked={form.selected.includes(n.featureId)}
                onCheckedChange={() => toggle(n.featureId)}
              />
              <span className="truncate">{n.displayName}</span>
            </label>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1">
          <span className="text-caption-1 text-label-secondary block">Move East/West (°)</span>
          <Input
            type="number"
            step="0.5"
            value={form.translateLng}
            onChange={(e) => setForm((prev) => ({ ...prev, translateLng: e.target.value }))}
          />
        </label>
        <label className="space-y-1">
          <span className="text-caption-1 text-label-secondary block">Move North/South (°)</span>
          <Input
            type="number"
            step="0.5"
            value={form.translateLat}
            onChange={(e) => setForm((prev) => ({ ...prev, translateLat: e.target.value }))}
          />
        </label>
        <label className="space-y-1">
          <span className="text-caption-1 text-label-secondary block">Rotate (°)</span>
          <Input
            type="number"
            step="1"
            value={form.rotateDeg}
            onChange={(e) => setForm((prev) => ({ ...prev, rotateDeg: e.target.value }))}
          />
        </label>
        <label className="space-y-1">
          <span className="text-caption-1 text-label-secondary block">Scale (%)</span>
          <Input
            type="number"
            step="5"
            min="25"
            max="400"
            value={form.scalePct}
            onChange={(e) => setForm((prev) => ({ ...prev, scalePct: e.target.value }))}
          />
        </label>
      </div>

      <div className="space-y-2">
        <label className="text-footnote text-label flex cursor-pointer items-center gap-2">
          <Checkbox
            checked={canEditCoastline && form.includeLandAndTerrain}
            disabled={!canEditCoastline}
            onCheckedChange={(checked) =>
              setForm((prev) => ({ ...prev, includeLandAndTerrain: checked === true }))
            }
          />
          <span className={!canEditCoastline ? "text-label-secondary" : undefined}>
            Move underlying land and terrain
          </span>
        </label>
        {!canEditCoastline && (
          <p className="text-caption-2 text-label-secondary">
            Moving land and terrain requires the Edit coastlines &amp; islands permission from the
            realm founder.
          </p>
        )}
        <label className="text-footnote text-label flex cursor-pointer items-center gap-2">
          <Checkbox
            checked={form.allowOverlap}
            onCheckedChange={(checked) =>
              setForm((prev) => ({ ...prev, allowOverlap: checked === true }))
            }
          />
          Allow overlapping neighbour nations
        </label>
      </div>

      <div className="flex items-center gap-2">
        {!isIdentity && (
          <Button
            variant="ghost"
            onClick={() => setForm((prev) => resetTransformDraftValues(prev))}
          >
            Reset
          </Button>
        )}
        <Button
          className="flex-1"
          disabled={form.selected.length === 0 || transform.isPending}
          onClick={() =>
            transform.mutate({
              realm,
              featureIds: form.selected,
              translateLng: parsed.translateLng,
              translateLat: parsed.translateLat,
              rotateDeg: parsed.rotateDeg,
              scaleFactor: parsed.scaleFactor,
              includeLandAndTerrain: canEditCoastline && form.includeLandAndTerrain,
              allowOverlap: form.allowOverlap,
            })
          }
        >
          {transform.isPending ? "Transforming…" : `Transform ${form.selected.length} selected`}
        </Button>
      </div>
    </div>
  );
}

export function TerrainAreaTab({
  realm,
  autoApply,
  canEditCoastline = true,
  sketchPoints,
  draft,
  onDraftChange,
  onStartSketch,
  onClearSketch,
  onDone,
}: {
  realm: string | undefined;
  autoApply?: boolean | number;
  canEditCoastline?: boolean;
  sketchPoints: ReadonlyArray<[number, number]>;
  draft?: TerrainAreaDraft;
  onDraftChange?: (next: TerrainAreaDraft) => void;
  onStartSketch: (req: SketchRequest) => void;
  onClearSketch: () => void;
  onDone: () => void;
}) {
  const notify = useNotify();
  const utils = api.useUtils();
  const [localForm, setLocalForm] = useState<TerrainAreaDraft>(INITIAL_BUILDING_DRAFTS.terrain);
  const form = draft ?? localForm;
  const setForm = (updater: (prev: TerrainAreaDraft) => TerrainAreaDraft) => {
    const next = updater(form);
    if (onDraftChange) onDraftChange(next);
    else setLocalForm(next);
  };

  const gen = api.geoEditor.generateTerrainArea.useMutation({
    onSuccess: (res) => {
      invalidateMapViews(utils, { list: false });
      void utils.geoEditor.mapHistory.invalidate();
      void utils.geoEditor.mapUndoState.invalidate();
      void utils.geoEditor.terrainUpdateStatus.invalidate();
      notify.success(
        `Generated ${res.bandCount} terrain bands`,
        "Blended into surrounding relief; rebuild queued."
      );
      onClearSketch();
      onDone();
    },
    onError: (err) => notify.error("Could not generate terrain", err.message),
  });

  const poly = sketchArea(sketchPoints);
  const submit = () => {
    if (!poly || !canEditCoastline) return;
    gen.mutate({
      realm,
      areaGeometry: poly,
      seed: Math.max(1, Number(form.seed) || 42),
      reliefStrength: Math.max(0.15, Math.min(1, (Number(form.strength) || 65) / 100)),
      mountainChains: Math.max(1, Math.min(6, Number(form.chains) || 2)),
      surroundingElevationM: Math.max(0, Number(form.blendElev) || 0),
    });
  };
  useAutoApply(autoApply, submit);

  return (
    <div className="space-y-4">
      <SketchTriggerRow
        hasPoly={!!poly}
        pointCount={sketchPoints.length}
        idleLabel="Draw area on map"
        redrawLabel="Redraw area"
        badgeText={`${sketchPoints.length} vertices`}
        disabled={!canEditCoastline}
        onClick={() =>
          onStartSketch({ tab: "terrain", kind: "polygon", label: "Terrain generation area" })
        }
      />

      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1">
          <span className="text-caption-1 text-label-secondary block">Seed</span>
          <Input
            type="number"
            value={form.seed}
            onChange={(e) => setForm((prev) => ({ ...prev, seed: e.target.value }))}
          />
        </label>
        <label className="space-y-1">
          <span className="text-caption-1 text-label-secondary block">Mountain chains (1–6)</span>
          <Input
            type="number"
            min="1"
            max="6"
            value={form.chains}
            onChange={(e) => setForm((prev) => ({ ...prev, chains: e.target.value }))}
          />
        </label>
        <label className="space-y-1">
          <span className="text-caption-1 text-label-secondary block">Relief strength (%)</span>
          <Input
            type="number"
            min="15"
            max="100"
            value={form.strength}
            onChange={(e) => setForm((prev) => ({ ...prev, strength: e.target.value }))}
          />
        </label>
        <label className="space-y-1">
          <span className="text-caption-1 text-label-secondary block">Edge blend (m)</span>
          <Input
            type="number"
            min="0"
            max="4000"
            value={form.blendElev}
            onChange={(e) => setForm((prev) => ({ ...prev, blendElev: e.target.value }))}
          />
        </label>
      </div>

      {!canEditCoastline && (
        <p className="text-caption-1 text-label-secondary">
          Generating local terrain requires the Edit coastlines &amp; islands permission from the
          realm founder.
        </p>
      )}

      <Button
        className="w-full"
        disabled={!poly || gen.isPending || !canEditCoastline}
        title={!canEditCoastline ? 'Requires "Edit coastlines & islands" permission' : undefined}
        onClick={submit}
      >
        {gen.isPending ? "Generating…" : "Generate terrain in area"}
      </Button>
    </div>
  );
}
