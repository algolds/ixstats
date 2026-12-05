"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import type { Feature, Polygon } from "geojson";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { useRealmMapDisplay } from "~/components/maps/core/hooks/useRealmMapDisplay";
import { useMapRealm } from "~/components/maps/core/MapRealmContext";
import { useDecodedMapLayers, useRetryMapLayers } from "~/hooks/useMapLayerData";
import { useNotify } from "~/hooks/useNotify";
import { useWorldGenerator } from "~/hooks/useWorldGenerator";
import { useWorldPreview } from "~/hooks/useWorldPreview";
import { api } from "~/trpc/react";
import type { PhysicalLayer } from "~/lib/maps/import/options";
import type { LandMaskLayers } from "~/lib/worldgen/land-mask";
import { controlAvailability } from "~/lib/worldgen/world-controls";
import {
  MASK_LAYER_TYPES,
  hasRealmBorders,
  hasRealmLand,
  landMaskLayersFrom,
} from "~/lib/worldgen/realm-land-mask";
import { createWorldWorker } from "~/lib/worldgen/worker/create-world-worker";
import type { WorldWorkerFactory } from "~/lib/worldgen/worker/world-messages";
import { useWorldRecipe } from "../hooks/useWorldRecipe";
import { useDrawingEngine } from "../hooks/useDrawingEngine";
import { useRealmPlanetRadius } from "~/components/maps/core/hooks/useRealmMapDisplay";
import { sketchArea, type Pt } from "~/lib/maps/editor/drawing/sketch";
import { WorldAdvancedSection } from "./WorldAdvancedSection";
import { WorldApplyRegion, type WorldLock } from "./WorldApplyRegion";
import { WorldBasicControls } from "./WorldBasicControls";
import { WorldLockUnknownNotice, WorldLockedNotice } from "./WorldLockedNotice";
import { WorldSourceSection, type RealmMapState } from "./WorldSourceSection";
import { WorldProgress, WorldStats } from "./WorldStatsSection";

/** A guided step of generating a world. Without one, the panel shows every section. */
export type WorldPanelStep = "start" | "tune" | "preview" | "apply";

interface WorldPanelProps {
  /** The map the draft is drawn on; null until it is up */
  map: MapLibreMap | null;
  /** Starts the generator's worker; tests pass a fake */
  createWorker?: WorldWorkerFactory;
  /** Shows only this step's sections (the lock notices always show); undefined shows all of them */
  step?: WorldPanelStep;
}

type Display = NonNullable<ReturnType<typeof useRealmMapDisplay>>;

const NO_POINTS: Pt[] = [];

const PHYSICAL_LAYER_CHOICES: readonly { id: PhysicalLayer; label: string }[] = [
  { id: "altitudes", label: "Elevation bands & relief" },
  { id: "climate", label: "Climate zones" },
  { id: "rivers", label: "Rivers" },
  { id: "lakes", label: "Lakes" },
  { id: "icecaps", label: "Icecaps" },
];

/** Decodes a black-and-white landmask image into coarse equirectangular land polygons (white = land). */
async function decodeMaskPngToFeatures(file: File): Promise<Feature<Polygon>[]> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not read landmask image"));
      el.src = url;
    });
    const w = 128;
    const h = 64;
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return [];
    ctx.drawImage(img, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;
    const features: Feature<Polygon>[] = [];
    const cellW = 360 / w;
    const cellH = 180 / h;
    for (let y = 0; y < h; y++) {
      let runStart = -1;
      const latMax = 90 - y * cellH;
      const latMin = 90 - (y + 1) * cellH;
      for (let x = 0; x <= w; x++) {
        const isWhite =
          x < w &&
          (data[(y * w + x) * 4]! + data[(y * w + x) * 4 + 1]! + data[(y * w + x) * 4 + 2]!) / 3 >=
            128;
        if (isWhite && runStart === -1) runStart = x;
        else if (!isWhite && runStart !== -1) {
          const lngMin = -180 + runStart * cellW;
          const lngMax = -180 + x * cellW;
          features.push({
            type: "Feature",
            properties: {},
            geometry: {
              type: "Polygon",
              coordinates: [
                [
                  [lngMin, latMin],
                  [lngMax, latMin],
                  [lngMax, latMax],
                  [lngMin, latMax],
                  [lngMin, latMin],
                ],
              ],
            },
          });
          runStart = -1;
        }
      }
    }
    return features;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * The World tab of the world editor: generate a world for the realm, preview it on the map, and tune it. Keyed by
 * the realm, so one realm's draft is never previewed on another.
 */
export function WorldPanel(props: WorldPanelProps) {
  const display = useRealmMapDisplay();
  if (!display) {
    return <p className="text-label-secondary text-footnote p-3">Loading the realm.</p>;
  }
  return <RealmWorldPanel key={display.realmId} display={display} {...props} />;
}

interface MapLoad {
  ready: boolean;
  pending: boolean;
  /** A layer (or the map's version) could not be loaded */
  failed: boolean;
}

function realmMapState(hasRealmMap: boolean, { ready, pending, failed }: MapLoad): RealmMapState {
  if (!hasRealmMap) return "none";
  if (ready) return "ready";
  if (failed) return "failed";
  return pending ? "loading" : "failed";
}

function RealmWorldPanel({
  display,
  map,
  createWorker = createWorldWorker,
  step,
}: WorldPanelProps & { display: Display }) {
  const notify = useNotify();
  const shows = (section: WorldPanelStep) => step === undefined || step === section;
  const generator = useWorldGenerator(createWorker);
  const { active } = useWorldPreview(map, generator.result);

  const realm = useMapRealm();
  const loaded = useDecodedMapLayers({ layers: MASK_LAYER_TYPES, realm });
  const realmMapLayers = useMemo(() => landMaskLayersFrom(loaded.layers), [loaded.layers]);
  const hasRealmMap =
    display.layerTypes.includes("political") || display.layerTypes.includes("background");
  const mapFailed = !!loaded.error;
  const realmHasBorders = hasRealmBorders(realmMapLayers);
  const realmMapReady = !loaded.isPending && !mapFailed && hasRealmLand(realmMapLayers);
  const retryMap = useRetryMapLayers();

  const [keepBorders, setKeepBorders] = useState(true);
  const effectiveKeepBorders = realmHasBorders ? keepBorders : false;

  // Continent sketching state (full-world "Sketch" source)
  const [sketchedContinents, setSketchedContinents] = useState<Feature<Polygon>[]>([]);
  const [sketchVersion, setSketchVersion] = useState(0);
  const maskDecodeSeqRef = useRef(0);
  useEffect(
    () => () => {
      maskDecodeSeqRef.current += 1;
    },
    []
  );
  // The continent being drawn: null when not drawing
  const [drawPoints, setDrawPoints] = useState<Array<[number, number]> | null>(null);
  const sketchPoints = drawPoints ?? NO_POINTS;
  const planetKm = useRealmPlanetRadius(realm);
  /** A finished continent joins the sketch (split in two when it straddles ±180°) */
  const finishDraw = (points: readonly Pt[]) => {
    const area = sketchArea(points);
    if (!area) return;
    const polys = area.type === "Polygon" ? [area.coordinates] : area.coordinates;
    const feats = polys.map((coordinates): Feature<Polygon> => ({
      type: "Feature",
      properties: {},
      geometry: { type: "Polygon", coordinates },
    }));
    setSketchedContinents((prev) => [...prev, ...feats]);
    setSketchVersion((v) => v + 1);
    setDrawPoints(null);
  };
  useDrawingEngine({
    map,
    active: drawPoints !== null,
    visible: drawPoints !== null,
    kind: "polygon",
    phase: "drawing",
    points: sketchPoints,
    planetKm,
    onChange: setDrawPoints,
    onFinish: finishDraw,
    onStepBack: () => setDrawPoints(null),
    onApply: () => finishDraw(sketchPoints),
    onUndo: () => setDrawPoints((prev) => prev && prev.slice(0, -1)),
  });

  const sketchLandMaskLayers = useMemo<LandMaskLayers | null>(
    () =>
      sketchedContinents.length > 0
        ? { background: { type: "FeatureCollection", features: sketchedContinents } }
        : null,
    [sketchedContinents]
  );

  // Founder physical-only layer selection when claims lock full world replacement.
  const [physicalLayers, setPhysicalLayers] = useState<PhysicalLayer[]>([
    "altitudes",
    "climate",
    "rivers",
    "lakes",
  ]);
  const togglePhysicalLayer = (layer: PhysicalLayer, checked: boolean) => {
    setPhysicalLayers((prev) =>
      checked ? (prev.includes(layer) ? prev : [...prev, layer]) : prev.filter((l) => l !== layer)
    );
  };

  const recipe = useWorldRecipe({
    scope: display.realmId,
    realmSlug: display.realmSlug,
    hasRealmMap,
    realmMapReady,
    realmMapLayers,
    realmMapVersion: loaded.version,
    keepBorders: effectiveKeepBorders,
    sketchLandMaskLayers,
    sketchVersion,
    generator,
  });
  const { controls } = recipe;
  const generating = generator.state === "generating";

  const statusQuery = api.realms.map.worldStatus.useQuery(
    { realm: display.realmSlug ?? "" },
    { enabled: !!display.realmSlug, retry: false, staleTime: 15_000 }
  );
  const status = statusQuery.data;
  const lock: WorldLock = statusQuery.isError
    ? {
        phase: "failed",
        message: statusQuery.error?.message ?? "The realm's claims could not be read",
        retry: () => void statusQuery.refetch(),
      }
    : status
      ? { phase: "ready", status }
      : { phase: "loading" };

  const available = controlAvailability(
    controls.source,
    controls.source === "realm-map" ? effectiveKeepBorders : false
  );
  const hasWorld = generator.result !== null;
  const claimedPhysicalMode = status?.lockReason === "claims" && controls.source === "realm-map";

  const sketchControls = {
    continentCount: sketchedContinents.length,
    drawing: drawPoints !== null,
    pointCount: sketchPoints.length,
    onStartDraw: () => setDrawPoints([]),
    onUndoPoint: () => setDrawPoints((prev) => prev && prev.slice(0, -1)),
    onCancelDraw: () => setDrawPoints(null),
    onFinishDraw: () => finishDraw(sketchPoints),
    onClearAll: () => {
      maskDecodeSeqRef.current += 1;
      setSketchedContinents([]);
      setSketchVersion((v) => v + 1);
      setDrawPoints(null);
    },
    onUploadMask: (file: File) => {
      const seq = maskDecodeSeqRef.current + 1;
      maskDecodeSeqRef.current = seq;
      void decodeMaskPngToFeatures(file)
        .then((feats) => {
          if (maskDecodeSeqRef.current !== seq) return;
          if (feats.length === 0) {
            notify.error(
              "No land found in image",
              "Use a black-and-white landmask where white pixels represent land."
            );
            return;
          }
          setSketchedContinents(feats);
          setSketchVersion((v) => v + 1);
        })
        .catch((err) => {
          if (maskDecodeSeqRef.current !== seq) return;
          notify.error(
            "Could not load landmask",
            err instanceof Error ? err.message : "Could not read landmask image"
          );
        });
    },
  };

  return (
    <div className="text-footnote flex flex-col gap-4 p-3">
      {status?.lockReason && (
        <WorldLockedNotice
          lockReason={status.lockReason}
          pendingClaims={status.pendingClaims}
          approvedClaims={status.approvedClaims}
          canReviewClaims={status.canReviewClaims}
          realmSlug={display.realmSlug}
        />
      )}
      {lock.phase === "failed" && <WorldLockUnknownNotice />}

      {shows("start") && (
        <WorldSourceSection
          controls={controls}
          seed={recipe.seed}
          realmMap={realmMapState(hasRealmMap, {
            ready: realmMapReady,
            pending: loaded.isPending,
            failed: mapFailed,
          })}
          hasBorders={realmHasBorders}
          keepBorders={effectiveKeepBorders}
          onKeepBordersChange={realmHasBorders ? setKeepBorders : undefined}
          sketch={sketchControls}
          realmSlug={display.realmSlug}
          onRetryMap={retryMap}
          onPickSource={recipe.pickSource}
          onPickPreset={recipe.pickPreset}
          onCommitSeed={recipe.commitSeed}
          onReroll={recipe.reroll}
        />
      )}

      {shows("tune") && (
        <>
          <WorldBasicControls
            controls={controls}
            available={available}
            onLive={recipe.setLive}
            onCommit={recipe.apply}
          />
          <WorldAdvancedSection
            realmSlug={display.realmSlug}
            controls={controls}
            available={available}
            onLive={recipe.setLive}
            onCommit={recipe.apply}
          />
        </>
      )}

      {/* Keep Generate preview + progress visible across Start, Tune, and Preview so users never see a silent blank map. */}
      {(shows("start") || shows("tune") || shows("preview")) && (
        <WorldProgress view={generator} hasWorld={hasWorld} onGenerate={recipe.generateNow} />
      )}

      {shows("preview") && (
        <>
          {generator.result && <WorldStats stats={generator.result.stats} />}

          {hasWorld && (
            <Button variant="ghost" size="sm" className="self-start" onClick={recipe.discard}>
              Discard draft
            </Button>
          )}
        </>
      )}

      {/* Keep WorldApplyRegion mounted across steps (hidden when not on Apply) so clicking Back preserves uploads. */}
      <div className={shows("apply") ? "space-y-3" : "hidden"}>
        {claimedPhysicalMode && (
          <div className="bg-fill-3/40 border-separator rounded-control space-y-2 border p-2.5">
            <p className="text-caption text-label font-medium">
              Regenerate physical layers (claimed nations stay untouched)
            </p>
            <div className="grid grid-cols-2 gap-1.5">
              {PHYSICAL_LAYER_CHOICES.map((opt) => (
                <label
                  key={opt.id}
                  className="text-caption text-label flex cursor-pointer items-center gap-1.5"
                >
                  <Checkbox
                    checked={physicalLayers.includes(opt.id)}
                    onCheckedChange={(checked) => togglePhysicalLayer(opt.id, checked === true)}
                  />
                  {opt.label}
                </label>
              ))}
            </div>
          </div>
        )}
        <WorldApplyRegion
          realm={{ id: display.realmId, slug: display.realmSlug }}
          result={generator.result}
          source={controls.source}
          generating={generating}
          stale={recipe.stale || generator.state === "error"}
          mapVersion={loaded.version}
          lock={lock}
          onDiscardDraft={recipe.discard}
          layers={claimedPhysicalMode ? physicalLayers : undefined}
        />
      </div>
    </div>
  );
}
