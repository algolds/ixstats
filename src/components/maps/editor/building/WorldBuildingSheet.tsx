"use client";

import { useState } from "react";
import type { Polygon } from "geojson";
import { EditPencil } from "iconoir-react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { SegmentedControl } from "~/components/ui/segmented-control";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "~/components/ui/sheet";
import { ValueSelect } from "~/components/ui/value-select";
import { useNotify } from "~/hooks/useNotify";
import { api } from "~/trpc/react";
import type { CoastlineOperation } from "~/lib/maps/editor/building-geom";
import { invalidateMapViews } from "../hooks/state/geo-invalidation";
import type { SketchKind } from "../hooks/useWorldSketchOverlay";
import type { TraceImageState } from "../hooks/useTraceImageOverlay";
import { RealmWaterRoutesTab } from "./RealmWaterRoutesTab";
import { TraceImagePanel } from "./TraceImagePanel";

export type BuildingTab = "nation" | "coastline" | "transform" | "terrain" | "water" | "trace";

export interface SketchRequest {
  tab: BuildingTab;
  kind: SketchKind;
  label: string;
}

interface WorldBuildingSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialTab: BuildingTab;
  realm: string | undefined;
  nations: ReadonlyArray<{ featureId: string; displayName: string; countryId: string | null }>;
  countries: ReadonlyArray<{ id: string; name: string }>;
  sketchPoints: ReadonlyArray<[number, number]>;
  sketchTarget: SketchRequest | null;
  onStartSketch: (req: SketchRequest) => void;
  onClearSketch: () => void;
  trace: TraceImageState | null;
  onTraceChange: (next: TraceImageState | null) => void;
  onFitTraceToView: () => [number, number, number, number] | null;
  onMapChanged: () => void;
}

const TABS = [
  { value: "nation", label: "Nation" },
  { value: "coastline", label: "Coastline" },
  { value: "transform", label: "Transform" },
  { value: "terrain", label: "Terrain" },
  { value: "water", label: "Water & routes" },
  { value: "trace", label: "Trace" },
] as const;

const COAST_OPS: readonly (readonly [CoastlineOperation, string])[] = [
  ["grow", "Grow land"],
  ["cut", "Cut land"],
  ["add-island", "Add island"],
  ["remove-island", "Remove island"],
];

function closedPolygon(points: ReadonlyArray<[number, number]>): Polygon | null {
  if (points.length < 3) return null;
  return { type: "Polygon", coordinates: [[...points, points[0]!]] };
}

function DrawNationTab({
  realm,
  countries,
  sketchPoints,
  onStartSketch,
  onClearSketch,
  onDone,
}: {
  realm: string | undefined;
  countries: ReadonlyArray<{ id: string; name: string }>;
  sketchPoints: ReadonlyArray<[number, number]>;
  onStartSketch: (req: SketchRequest) => void;
  onClearSketch: () => void;
  onDone: () => void;
}) {
  const notify = useNotify();
  const utils = api.useUtils();
  const [name, setName] = useState("");
  const [fillColor, setFillColor] = useState("#4f7cac");
  const [countryId, setCountryId] = useState("");
  const [snap, setSnap] = useState(true);

  const create = api.geoEditor.createNationShape.useMutation({
    onSuccess: (res) => {
      invalidateMapViews(utils, { list: true });
      void utils.geoEditor.mapHistory.invalidate();
      void utils.geoEditor.mapUndoState.invalidate();
      notify.success(`Created nation shape “${res.displayName ?? name}”`);
      onClearSketch();
      onDone();
    },
    onError: (err) => notify.error("Could not create nation shape", err.message),
  });

  const poly = closedPolygon(sketchPoints);
  const countryOptions: readonly (readonly [string, string])[] = [
    ["", "Unclaimed shape (link later)"],
    ...countries.map((c) => [c.id, c.name] as const),
  ];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <Button
          variant="secondary"
          onClick={() => onStartSketch({ tab: "nation", kind: "polygon", label: "New nation border" })}
        >
          <EditPencil className="size-4" aria-hidden />
          {poly ? `Redraw (${sketchPoints.length} points)` : "Draw border on map"}
        </Button>
        {poly && <Badge variant="secondary">{sketchPoints.length} vertices ready</Badge>}
      </div>

      <Input
        aria-label="Nation shape name"
        placeholder="Nation name"
        value={name}
        onChange={(e) => setName(e.target.value)}
      />

      <div className="flex items-center justify-between gap-2">
        <label htmlFor="new-nation-color" className="text-footnote text-label-secondary">
          Map colour
        </label>
        <input
          id="new-nation-color"
          type="color"
          value={fillColor}
          onChange={(e) => setFillColor(e.target.value)}
          className="border-separator bg-surface h-7 w-10 cursor-pointer rounded-xs border p-0.5"
        />
      </div>

      <ValueSelect
        aria-label="Link to nation"
        value={countryId}
        onValueChange={setCountryId}
        options={countryOptions}
      />

      <label className="text-footnote text-label flex items-center gap-2">
        <input type="checkbox" checked={snap} onChange={(e) => setSnap(e.target.checked)} />
        Snap vertices to neighbour borders and coastline
      </label>

      <Button
        className="w-full"
        disabled={!poly || !name.trim() || create.isPending}
        onClick={() => {
          if (!poly) return;
          create.mutate({
            realm,
            name: name.trim(),
            geometry: poly,
            fillColor,
            snapToleranceDeg: snap ? 0.25 : 0,
            countryId: countryId || null,
          });
        }}
      >
        {create.isPending ? "Creating…" : "Create nation shape"}
      </Button>
    </div>
  );
}

function CoastlineTab({
  realm,
  sketchPoints,
  onStartSketch,
  onClearSketch,
  onDone,
}: {
  realm: string | undefined;
  sketchPoints: ReadonlyArray<[number, number]>;
  onStartSketch: (req: SketchRequest) => void;
  onClearSketch: () => void;
  onDone: () => void;
}) {
  const notify = useNotify();
  const utils = api.useUtils();
  const [operation, setOperation] = useState<CoastlineOperation>("grow");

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

  const poly = closedPolygon(sketchPoints);

  return (
    <div className="space-y-4">
      <ValueSelect
        aria-label="Coastline operation"
        value={operation}
        onValueChange={(v) => setOperation(v as CoastlineOperation)}
        options={COAST_OPS}
      />

      <div className="flex items-center justify-between gap-2">
        <Button
          variant="secondary"
          onClick={() => onStartSketch({ tab: "coastline", kind: "polygon", label: `Coastline (${operation})` })}
        >
          <EditPencil className="size-4" aria-hidden />
          {poly ? `Redraw (${sketchPoints.length} points)` : "Draw coastline area on map"}
        </Button>
        {poly && <Badge variant="secondary">{sketchPoints.length} vertices</Badge>}
      </div>

      <p className="text-caption-1 text-label-secondary">
        Cutting land or removing islands clips overlapping nations and regions automatically and queues a background terrain rebuild.
      </p>

      <Button
        className="w-full"
        disabled={!poly || edit.isPending}
        onClick={() => {
          if (!poly) return;
          edit.mutate({ realm, operation, geometry: poly });
        }}
      >
        {edit.isPending ? "Applying…" : "Apply coastline edit"}
      </Button>
    </div>
  );
}

function TransformAreaTab({
  realm,
  nations,
  onDone,
}: {
  realm: string | undefined;
  nations: ReadonlyArray<{ featureId: string; displayName: string }>;
  onDone: () => void;
}) {
  const notify = useNotify();
  const utils = api.useUtils();
  const [selected, setSelected] = useState<string[]>([]);
  const [translateLng, setTranslateLng] = useState("0");
  const [translateLat, setTranslateLat] = useState("0");
  const [rotateDeg, setRotateDeg] = useState("0");
  const [scalePct, setScalePct] = useState("100");

  const transform = api.geoEditor.transformArea.useMutation({
    onSuccess: (res) => {
      invalidateMapViews(utils, { list: true });
      void utils.geoEditor.mapHistory.invalidate();
      void utils.geoEditor.mapUndoState.invalidate();
      notify.success(`Transformed ${res.transformedNations} nation${res.transformedNations === 1 ? "" : "s"}`);
      onDone();
    },
    onError: (err) => notify.error("Could not transform area", err.message),
  });

  const toggle = (fid: string) =>
    setSelected((prev) => (prev.includes(fid) ? prev.filter((id) => id !== fid) : [...prev, fid]));

  return (
    <div className="space-y-4">
      <p className="text-caption-1 text-label-secondary">
        Select a group of nations (e.g. a continent). All selected borders and regions transform around one shared pivot so shared borders stay watertight.
      </p>

      <div className="border-separator max-h-40 space-y-1 overflow-y-auto rounded-md border p-2">
        {nations.map((n) => (
          <label key={n.featureId} className="text-footnote text-label flex cursor-pointer items-center gap-2 py-0.5">
            <input
              type="checkbox"
              checked={selected.includes(n.featureId)}
              onChange={() => toggle(n.featureId)}
            />
            <span className="truncate">{n.displayName}</span>
          </label>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1">
          <span className="text-caption-1 text-label-secondary block">Move East/West (°)</span>
          <Input type="number" step="0.5" value={translateLng} onChange={(e) => setTranslateLng(e.target.value)} />
        </label>
        <label className="space-y-1">
          <span className="text-caption-1 text-label-secondary block">Move North/South (°)</span>
          <Input type="number" step="0.5" value={translateLat} onChange={(e) => setTranslateLat(e.target.value)} />
        </label>
        <label className="space-y-1">
          <span className="text-caption-1 text-label-secondary block">Rotate (°)</span>
          <Input type="number" step="1" value={rotateDeg} onChange={(e) => setRotateDeg(e.target.value)} />
        </label>
        <label className="space-y-1">
          <span className="text-caption-1 text-label-secondary block">Scale (%)</span>
          <Input type="number" step="5" min="25" max="400" value={scalePct} onChange={(e) => setScalePct(e.target.value)} />
        </label>
      </div>

      <Button
        className="w-full"
        disabled={selected.length === 0 || transform.isPending}
        onClick={() =>
          transform.mutate({
            realm,
            featureIds: selected,
            translateLng: Number(translateLng) || 0,
            translateLat: Number(translateLat) || 0,
            rotateDeg: Number(rotateDeg) || 0,
            scaleFactor: Math.max(0.25, Math.min(4, (Number(scalePct) || 100) / 100)),
          })
        }
      >
        {transform.isPending ? "Transforming…" : `Transform ${selected.length} selected`}
      </Button>
    </div>
  );
}

function TerrainAreaTab({
  realm,
  sketchPoints,
  onStartSketch,
  onClearSketch,
  onDone,
}: {
  realm: string | undefined;
  sketchPoints: ReadonlyArray<[number, number]>;
  onStartSketch: (req: SketchRequest) => void;
  onClearSketch: () => void;
  onDone: () => void;
}) {
  const notify = useNotify();
  const utils = api.useUtils();
  const [seed, setSeed] = useState("1042");
  const [strength, setStrength] = useState("65");
  const [chains, setChains] = useState("2");
  const [blendElev, setBlendElev] = useState("200");

  const gen = api.geoEditor.generateTerrainArea.useMutation({
    onSuccess: (res) => {
      invalidateMapViews(utils, { list: false });
      void utils.geoEditor.mapHistory.invalidate();
      void utils.geoEditor.terrainUpdateStatus.invalidate();
      notify.success(`Generated ${res.bandCount} terrain bands`, "Blended into surrounding relief; rebuild queued.");
      onClearSketch();
      onDone();
    },
    onError: (err) => notify.error("Could not generate terrain", err.message),
  });

  const poly = closedPolygon(sketchPoints);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <Button
          variant="secondary"
          onClick={() => onStartSketch({ tab: "terrain", kind: "polygon", label: "Terrain generation area" })}
        >
          <EditPencil className="size-4" aria-hidden />
          {poly ? `Redraw area (${sketchPoints.length} points)` : "Draw area on map"}
        </Button>
        {poly && <Badge variant="secondary">{sketchPoints.length} vertices</Badge>}
      </div>

      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1">
          <span className="text-caption-1 text-label-secondary block">Seed</span>
          <Input type="number" value={seed} onChange={(e) => setSeed(e.target.value)} />
        </label>
        <label className="space-y-1">
          <span className="text-caption-1 text-label-secondary block">Mountain chains (1–6)</span>
          <Input type="number" min="1" max="6" value={chains} onChange={(e) => setChains(e.target.value)} />
        </label>
        <label className="space-y-1">
          <span className="text-caption-1 text-label-secondary block">Relief strength (%)</span>
          <Input type="number" min="15" max="100" value={strength} onChange={(e) => setStrength(e.target.value)} />
        </label>
        <label className="space-y-1">
          <span className="text-caption-1 text-label-secondary block">Edge blend (m)</span>
          <Input type="number" min="0" max="4000" value={blendElev} onChange={(e) => setBlendElev(e.target.value)} />
        </label>
      </div>

      <Button
        className="w-full"
        disabled={!poly || gen.isPending}
        onClick={() => {
          if (!poly) return;
          gen.mutate({
            realm,
            areaGeometry: poly,
            seed: Math.max(1, Number(seed) || 42),
            reliefStrength: Math.max(0.15, Math.min(1, (Number(strength) || 65) / 100)),
            mountainChains: Math.max(1, Math.min(6, Number(chains) || 2)),
            surroundingElevationM: Math.max(0, Number(blendElev) || 0),
          });
        }}
      >
        {gen.isPending ? "Generating…" : "Generate terrain in area"}
      </Button>
    </div>
  );
}

function WorldBuildingBody(props: Omit<WorldBuildingSheetProps, "open">) {
  const [tab, setTab] = useState<BuildingTab>(props.initialTab);
  const finish = () => {
    props.onOpenChange(false);
    props.onMapChanged();
  };

  return (
    <div className="space-y-4 p-4">
      <SegmentedControl
        aria-label="Build map tools section"
        fullWidth
        size="sm"
        asTabs
        options={TABS}
        value={tab}
        onValueChange={setTab}
      />
      {tab === "nation" && (
        <DrawNationTab
          realm={props.realm}
          countries={props.countries}
          sketchPoints={props.sketchPoints}
          onStartSketch={props.onStartSketch}
          onClearSketch={props.onClearSketch}
          onDone={finish}
        />
      )}
      {tab === "coastline" && (
        <CoastlineTab
          realm={props.realm}
          sketchPoints={props.sketchPoints}
          onStartSketch={props.onStartSketch}
          onClearSketch={props.onClearSketch}
          onDone={finish}
        />
      )}
      {tab === "transform" && (
        <TransformAreaTab realm={props.realm} nations={props.nations} onDone={finish} />
      )}
      {tab === "terrain" && (
        <TerrainAreaTab
          realm={props.realm}
          sketchPoints={props.sketchPoints}
          onStartSketch={props.onStartSketch}
          onClearSketch={props.onClearSketch}
          onDone={finish}
        />
      )}
      {tab === "water" && (
        <RealmWaterRoutesTab
          realm={props.realm}
          sketchPoints={props.sketchPoints}
          onStartSketch={props.onStartSketch}
          onClearSketch={props.onClearSketch}
        />
      )}
      {tab === "trace" && (
        <TraceImagePanel
          trace={props.trace}
          onChange={props.onTraceChange}
          onFitToView={props.onFitTraceToView}
        />
      )}
    </div>
  );
}

/** Sheet housing all Batch 3 world-building tools: draw nation, coastline, transform, terrain, realm water/routes, and trace image. */
export function WorldBuildingSheet({ open, ...rest }: WorldBuildingSheetProps) {
  return (
    <Sheet open={open} onOpenChange={rest.onOpenChange}>
      <SheetContent className="overflow-y-auto" size="wide">
        <SheetHeader>
          <SheetTitle>Build map tools</SheetTitle>
          <SheetDescription>
            Draw new nations, edit coastlines, transform regions, generate local terrain, trace images, and manage realm-owned rivers, lakes, and routes.
          </SheetDescription>
        </SheetHeader>
        {open && <WorldBuildingBody key={rest.initialTab} {...rest} />}
      </SheetContent>
    </Sheet>
  );
}
