"use client";

import { useState } from "react";
import { EditPencil, Trash } from "iconoir-react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { FacetList, FacetListSection, FacetRow } from "~/components/ui/facet-list";
import { Input } from "~/components/ui/input";
import { SegmentedControl } from "~/components/ui/segmented-control";
import { ValueSelect } from "~/components/ui/value-select";
import { useNotify } from "~/hooks/useNotify";
import { api } from "~/trpc/react";
import { confirmEditorAction } from "../components/EditorConfirmDialog";
import { invalidateMapViews } from "../hooks/state/geo-invalidation";
import {
  closedPolygon,
  INITIAL_WATER_ROUTE_DRAFT,
  type SketchRequest,
  type WaterRouteDraft,
} from "./building-types";

export { INITIAL_WATER_ROUTE_DRAFT, type WaterRouteDraft };

const ROUTE_TYPES: readonly (readonly [string, string])[] = [
  ["highway", "Highway"],
  ["rail", "Rail"],
  ["road", "Road"],
  ["shipping_lane", "Shipping lane"],
  ["air_corridor", "Air corridor"],
  ["canal", "Canal"],
];

function lineGeometry(points: ReadonlyArray<[number, number]>): { type: "LineString"; coordinates: [number, number][] } | null {
  if (points.length < 2) return null;
  return { type: "LineString", coordinates: [...points] };
}

/** Tab for managing realm-owned border-crossing rivers, lakes, and international routes (realm admins only). */
export function RealmWaterRoutesTab({
  realm,
  sketchPoints,
  initialKind,
  draft,
  onDraftChange,
  onStartSketch,
  onClearSketch,
}: {
  realm: string | undefined;
  sketchPoints: ReadonlyArray<[number, number]>;
  initialKind?: "river" | "lake" | "route";
  draft?: WaterRouteDraft;
  onDraftChange?: (next: WaterRouteDraft) => void;
  onStartSketch: (req: SketchRequest) => void;
  onClearSketch: () => void;
}) {
  const notify = useNotify();
  const utils = api.useUtils();
  const [localDraft, setLocalDraft] = useState<WaterRouteDraft>(() => ({
    ...INITIAL_WATER_ROUTE_DRAFT,
    kind: initialKind ?? "river",
  }));
  const current = draft ?? localDraft;
  const updateDraft = (patch: Partial<WaterRouteDraft>) => {
    const next = { ...current, ...patch };
    if (onDraftChange) onDraftChange(next);
    else setLocalDraft(next);
  };
  const { kind, name, routeType } = current;

  const { data } = api.geoFeatures.listRealmWaterAndRoutes.useQuery({ realm });

  const refresh = () => {
    invalidateMapViews(utils, { list: false });
    void utils.geoFeatures.listRealmWaterAndRoutes.invalidate();
    void utils.geoEditor.mapHistory.invalidate();
    void utils.geoEditor.mapUndoState.invalidate();
    void utils.transport?.getAllRoutesGeoJSON?.invalidate();
  };

  const addRiver = api.geoFeatures.createRealmRiver.useMutation({
    onSuccess: () => {
      updateDraft({ name: "" });
      onClearSketch();
      refresh();
      notify.success("Added realm river");
    },
    onError: (e) => notify.error("Could not add river", e.message),
  });
  const addLake = api.geoFeatures.createRealmLake.useMutation({
    onSuccess: () => {
      updateDraft({ name: "" });
      onClearSketch();
      refresh();
      notify.success("Added realm lake");
    },
    onError: (e) => notify.error("Could not add lake", e.message),
  });
  const addRoute = api.geoFeatures.createRealmRoute.useMutation({
    onSuccess: () => {
      updateDraft({ name: "" });
      onClearSketch();
      refresh();
      notify.success("Added realm route");
    },
    onError: (e) => notify.error("Could not add route", e.message),
  });
  const delRiver = api.geoFeatures.deleteRealmRiver.useMutation({
    onSuccess: () => {
      refresh();
      notify.success("Deleted realm river");
    },
    onError: (e) => notify.error("Could not delete river", e.message),
  });
  const delLake = api.geoFeatures.deleteRealmLake.useMutation({
    onSuccess: () => {
      refresh();
      notify.success("Deleted realm lake");
    },
    onError: (e) => notify.error("Could not delete lake", e.message),
  });
  const delRoute = api.geoFeatures.deleteRealmRoute.useMutation({
    onSuccess: () => {
      refresh();
      notify.success("Deleted realm route");
    },
    onError: (e) => notify.error("Could not delete route", e.message),
  });

  const geomReady = kind === "lake" ? !!closedPolygon(sketchPoints) : !!lineGeometry(sketchPoints);

  const submit = () => {
    if (!name.trim()) return;
    if (kind === "river") {
      const g = lineGeometry(sketchPoints);
      if (g) addRiver.mutate({ realm, name: name.trim(), geometry: g });
    } else if (kind === "lake") {
      const g = closedPolygon(sketchPoints);
      if (g) addLake.mutate({ realm, name: name.trim(), geometry: g });
    } else {
      const g = lineGeometry(sketchPoints);
      if (g) addRoute.mutate({ realm, name: name.trim(), routeType: routeType as "highway", geometry: g });
    }
  };

  const busy = addRiver.isPending || addLake.isPending || addRoute.isPending;

  return (
    <div className="space-y-4">
      <p className="text-caption-1 text-label-secondary">
        Border-crossing rivers, lakes, and international routes owned by the realm (admins only). Players keep their nation&apos;s own features.
      </p>

      <SegmentedControl
        aria-label="Realm feature type"
        fullWidth
        size="sm"
        value={kind}
        onValueChange={(nextKind) => updateDraft({ kind: nextKind })}
        options={[
          { value: "river", label: "River" },
          { value: "lake", label: "Lake" },
          { value: "route", label: "Route" },
        ]}
      />

      <div className="flex items-center justify-between gap-2">
        <Button
          variant="secondary"
          onClick={() =>
            onStartSketch({
              tab: "water",
              kind: kind === "lake" ? "polygon" : "line",
              label: `Realm ${kind}`,
              waterKind: kind,
            })
          }
        >
          <EditPencil className="size-4" aria-hidden />
          {geomReady ? `Redraw (${sketchPoints.length} pts)` : `Draw ${kind} on map`}
        </Button>
        {geomReady && <Badge variant="secondary">{sketchPoints.length} pts ready</Badge>}
      </div>

      <Input
        aria-label="Realm feature name"
        placeholder={kind === "route" ? "Trans-Continental Highway" : `Realm ${kind} name`}
        value={name}
        onChange={(e) => updateDraft({ name: e.target.value })}
      />

      {kind === "route" && (
        <ValueSelect
          aria-label="Route type"
          value={routeType}
          onValueChange={(nextType) => updateDraft({ routeType: nextType })}
          options={ROUTE_TYPES}
        />
      )}

      <Button className="w-full" disabled={!geomReady || !name.trim() || busy} onClick={submit}>
        {busy ? "Saving…" : `Save realm ${kind}`}
      </Button>

      {data && (data.rivers.length > 0 || data.lakes.length > 0 || data.routes.length > 0) && (
        <FacetList variant="plain">
          {data.rivers.length > 0 && (
            <FacetListSection variant="plain" header={`Realm rivers · ${data.rivers.length}`}>
              {data.rivers.map((r) => (
                <FacetRow
                  key={r.id}
                  title={r.name}
                  subtitle={r.lengthKm ? `${r.lengthKm.toLocaleString()} km` : undefined}
                  trailing={
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Delete river ${r.name}`}
                      onClick={async () => {
                        if (
                          !(await confirmEditorAction({
                            title: `Delete realm river “${r.name}”?`,
                            description: "This can be undone from History.",
                            confirmLabel: "Delete",
                            destructive: true,
                          }))
                        )
                          return;
                        delRiver.mutate({ realm, riverId: r.id });
                      }}
                    >
                      <Trash className="size-3.5" aria-hidden />
                    </Button>
                  }
                />
              ))}
            </FacetListSection>
          )}
          {data.lakes.length > 0 && (
            <FacetListSection variant="plain" header={`Realm lakes · ${data.lakes.length}`}>
              {data.lakes.map((l) => (
                <FacetRow
                  key={l.id}
                  title={l.name}
                  subtitle={l.areaSqKm ? `${l.areaSqKm.toLocaleString()} km²` : undefined}
                  trailing={
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Delete lake ${l.name}`}
                      onClick={async () => {
                        if (
                          !(await confirmEditorAction({
                            title: `Delete realm lake “${l.name}”?`,
                            description: "This can be undone from History.",
                            confirmLabel: "Delete",
                            destructive: true,
                          }))
                        )
                          return;
                        delLake.mutate({ realm, lakeId: l.id });
                      }}
                    >
                      <Trash className="size-3.5" aria-hidden />
                    </Button>
                  }
                />
              ))}
            </FacetListSection>
          )}
          {data.routes.length > 0 && (
            <FacetListSection variant="plain" header={`Realm routes · ${data.routes.length}`}>
              {data.routes.map((r) => (
                <FacetRow
                  key={r.id}
                  title={r.name ?? r.routeType}
                  subtitle={`${r.routeType}${r.lengthKm ? ` · ${r.lengthKm.toLocaleString()} km` : ""}`}
                  trailing={
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Delete route ${r.name ?? r.routeType}`}
                      onClick={async () => {
                        if (
                          !(await confirmEditorAction({
                            title: `Delete realm route “${r.name ?? r.routeType}”?`,
                            description: "This can be undone from History.",
                            confirmLabel: "Delete",
                            destructive: true,
                          }))
                        )
                          return;
                        delRoute.mutate({ realm, routeId: r.id });
                      }}
                    >
                      <Trash className="size-3.5" aria-hidden />
                    </Button>
                  }
                />
              ))}
            </FacetListSection>
          )}
        </FacetList>
      )}
    </div>
  );
}
