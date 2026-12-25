"use client";

import { useEffect, useState } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { feature as toFeature } from "@turf/helpers";
import type { MultiPolygon, Polygon } from "geojson";
import { MailIn } from "iconoir-react";
import { Button } from "~/components/ui/button";
import { Label } from "~/components/ui/label";
import { Textarea } from "~/components/ui/textarea";
import { useNotify } from "~/hooks/useNotify";
import { frameBox } from "~/lib/maps/editor/frame-box";
import { api } from "~/trpc/react";
import { invalidateMapViews } from "../hooks/state/geo-invalidation";
import { InspectorHeader } from "./InspectorHeader";

const SOURCE = "editor-request-preview";
type Area = Polygon | MultiPolygon;

const proposedShape = (data: object | null): Area | null => {
  const g = (data as { geometry?: { type?: string } } | null)?.geometry;
  return g?.type === "Polygon" || g?.type === "MultiPolygon" ? (g as Area) : null;
};

/** Outside the effect's try: the React Compiler skips a `||` inside try/catch */
const previewTint = () =>
  getComputedStyle(document.documentElement).getPropertyValue("--color-tint").trim() ||
  "hsl(217 91% 60%)";

/** Draws the requested outline on the map (dashed, in the tint) while the request is open. */
function useRequestPreview(map: MapLibreMap | null, shape: Area | null) {
  useEffect(() => {
    if (!map || !shape) return;
    const cleanup = () => {
      try {
        if (map.getLayer(SOURCE)) map.removeLayer(SOURCE);
        if (map.getSource(SOURCE)) map.removeSource(SOURCE);
      } catch {
        // Ignore teardown errors when map is disposed or style is mid-reload
      }
    };
    const mount = () => {
      if (!map.isStyleLoaded()) return;
      try {
        const tint = previewTint();
        if (map.getSource(SOURCE)) {
          (map.getSource(SOURCE) as import("maplibre-gl").GeoJSONSource).setData(toFeature(shape));
        } else {
          map.addSource(SOURCE, { type: "geojson", data: toFeature(shape) });
        }
        if (!map.getLayer(SOURCE)) {
          map.addLayer({
            id: SOURCE,
            type: "line",
            source: SOURCE,
            paint: { "line-color": tint, "line-width": 2.5, "line-dasharray": [2, 1.5] },
          });
        }
      } catch {
        // Ignore while style reloads
      }
    };
    mount();
    map.on("styledata", mount);
    return () => {
      map.off("styledata", mount);
      cleanup();
    };
  }, [map, shape]);
}

interface RequestInspectorProps {
  realm: string;
  requestId: string;
  map: MapLibreMap | null;
  canApprove?: boolean;
  onDone: () => void;
}

/** A player's map edit request: who asks for what, the requested outline on the map, and Approve or Reject. */
export function RequestInspector({
  realm,
  requestId,
  map,
  canApprove = true,
  onDone,
}: RequestInspectorProps) {
  const notify = useNotify();
  const utils = api.useUtils();
  const [note, setNote] = useState("");
  const { data: queue = [] } = api.geoEditor.realmEditQueue.useQuery({ realm });
  const request = queue.find((r) => r.id === requestId);
  const shape = proposedShape((request?.proposedData as object | null) ?? null);
  useRequestPreview(map, shape);
  const settled = (verb: string) => () => {
    void utils.geoEditor.realmEditQueue.invalidate();
    void utils.geoEditor.mapHistory.invalidate();
    void utils.geoEditor.mapUndoState.invalidate();
    invalidateMapViews(utils, { list: true });
    notify.success(`Request ${verb}`);
    onDone();
  };
  const onError = (error: { message: string }) =>
    notify.error("Could not review the request", error.message);
  const approve = api.geoEditor.realmApproveEdit.useMutation({
    onSuccess: settled("approved"),
    onError,
  });
  const reject = api.geoEditor.realmRejectEdit.useMutation({
    onSuccess: settled("rejected"),
    onError,
  });

  if (!request)
    return (
      <p className="text-footnote text-label-secondary p-4">This request was already reviewed.</p>
    );
  const busy = approve.isPending || reject.isPending;
  const input = { realm, editId: requestId, reviewNote: note.trim() || undefined };
  return (
    <div>
      <InspectorHeader
        icon={<MailIn className="h-4 w-4" />}
        title={request.countryName}
        kind="Map request"
        onClose={onDone}
      />
      <div className="space-y-3 p-3">
        <p className="text-callout text-label">
          Asks to change{" "}
          {request.editType === "border_adjust" ? "its border" : `a ${request.editType}`} ·{" "}
          {new Date(request.createdAt).toLocaleDateString()}
        </p>
        {shape && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              const box = frameBox([shape]);
              if (box) map?.fitBounds(box, { padding: 80 });
            }}
          >
            Show the requested outline
          </Button>
        )}
        <div className="space-y-1">
          <Label htmlFor="review-note" className="text-subhead">
            Note to the player
          </Label>
          <Textarea
            id="review-note"
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
        {!canApprove && (
          <p className="text-caption-1 text-label-secondary">
            Reviewing player requests requires the Approve border requests permission from the realm
            founder.
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button
            variant="ghost"
            disabled={busy || !canApprove}
            title={!canApprove ? 'Requires "Approve border requests" permission' : undefined}
            onClick={() => reject.mutate(input)}
          >
            Reject
          </Button>
          <Button
            disabled={busy || !canApprove}
            title={!canApprove ? 'Requires "Approve border requests" permission' : undefined}
            onClick={() => approve.mutate(input)}
          >
            Approve
          </Button>
        </div>
      </div>
    </div>
  );
}
