"use client";

import { useState } from "react";
import { EditPencil, Trash } from "iconoir-react";
import { Button } from "~/components/ui/button";
import { FacetList, FacetListSection, FacetRow } from "~/components/ui/facet-list";
import { Input } from "~/components/ui/input";
import { SegmentedControl } from "~/components/ui/segmented-control";
import { ValueSelect } from "~/components/ui/value-select";
import { useNotify } from "~/hooks/useNotify";
import { api } from "~/trpc/react";
import { confirmEditorAction } from "../components/EditorConfirmDialog";
import { invalidateMapViews } from "../hooks/state/geo-invalidation";
import { sketchArea, sketchLine } from "~/lib/maps/editor/drawing/sketch";
import { useAutoApply } from "./useAutoApply";
import {
  INITIAL_WATER_ROUTE_DRAFT,
  WATER_LABELS,
  type SketchRequest,
  type WaterRouteDraft,
} from "./building-types";

export { INITIAL_WATER_ROUTE_DRAFT, type WaterRouteDraft };

const ROUTE_TYPES: readonly (readonly [string, string])[] = [
  ["highway", "Highway"],
  ["rail", "Rail"],
  ["road", "Road"],
  ["shipping_lane", "Shipping lane"],
  ["air_corridor", "Air route"],
  ["canal", "Canal"],
];
const ROUTE_TYPE_LABELS = new Map(ROUTE_TYPES);

/** Tab for managing realm-owned border-crossing rivers, lakes, and international routes (realm admins only). */
export function RealmWaterRoutesTab({
  realm,
  autoApply,
  sketchPoints,
  initialKind,
  draft,
  onDraftChange,
  onStartSketch,
  onClearSketch,
}: {
  realm: string | undefined;
  autoApply?: number;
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
      notify.success("Added river");
    },
    onError: (e) => notify.error("Could not add the river", e.message),
  });
  const addLake = api.geoFeatures.createRealmLake.useMutation({
    onSuccess: () => {
      updateDraft({ name: "" });
      onClearSketch();
      refresh();
      notify.success("Added lake");
    },
    onError: (e) => notify.error("Could not add the lake", e.message),
  });
  const addRoute = api.geoFeatures.createRealmRoute.useMutation({
    onSuccess: () => {
      updateDraft({ name: "" });
      onClearSketch();
      refresh();
      notify.success("Added route");
    },
    onError: (e) => notify.error("Could not add the route", e.message),
  });
  const delRiver = api.geoFeatures.deleteRealmRiver.useMutation({
    onSuccess: () => {
      refresh();
      notify.success("Deleted river");
    },
    onError: (e) => notify.error("Could not delete the river", e.message),
  });
  const delLake = api.geoFeatures.deleteRealmLake.useMutation({
    onSuccess: () => {
      refresh();
      notify.success("Deleted lake");
    },
    onError: (e) => notify.error("Could not delete the lake", e.message),
  });
  const delRoute = api.geoFeatures.deleteRealmRoute.useMutation({
    onSuccess: () => {
      refresh();
      notify.success("Deleted route");
    },
    onError: (e) => notify.error("Could not delete the route", e.message),
  });

  const area = kind === "lake" ? sketchArea(sketchPoints) : null;
  const line = kind === "lake" ? null : sketchLine(sketchPoints);
  const geomReady = !!(area ?? line);

  const submit = () => {
    if (!name.trim()) return;
    if (kind === "river" && line) addRiver.mutate({ realm, name: name.trim(), geometry: line });
    else if (kind === "lake" && area) addLake.mutate({ realm, name: name.trim(), geometry: area });
    else if (kind === "route" && line)
      addRoute.mutate({
        realm,
        name: name.trim(),
        routeType: routeType as "highway",
        geometry: line,
      });
  };
  useAutoApply(autoApply, submit);

  const busy = addRiver.isPending || addLake.isPending || addRoute.isPending;

  return (
    <div className="space-y-4">
      <SegmentedControl
        aria-label="Type"
        fullWidth
        size="sm"
        value={kind}
        onValueChange={(nextKind) => updateDraft({ kind: nextKind })}
        options={[
          { value: "river", label: WATER_LABELS.river },
          { value: "lake", label: WATER_LABELS.lake },
          { value: "route", label: WATER_LABELS.route },
        ]}
      />

      <Button
        variant="secondary"
        onClick={() =>
          onStartSketch({
            tab: "water",
            kind: kind === "lake" ? "polygon" : "line",
            label: WATER_LABELS[kind],
            waterKind: kind,
          })
        }
      >
        <EditPencil className="size-4" aria-hidden />
        {geomReady ? "Redraw" : "Draw"}
      </Button>

      <Input
        aria-label="Name"
        placeholder={`${WATER_LABELS[kind]} name`}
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
        {busy ? "Adding…" : `Add ${kind}`}
      </Button>

      {data && (data.rivers.length > 0 || data.lakes.length > 0 || data.routes.length > 0) && (
        <FacetList variant="plain">
          {data.rivers.length > 0 && (
            <FacetListSection variant="plain" header={`Rivers · ${data.rivers.length}`}>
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
                            title: `Delete river “${r.name}”?`,
                            description: "Undo (Ctrl+Z) restores it.",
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
            <FacetListSection variant="plain" header={`Lakes · ${data.lakes.length}`}>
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
                            title: `Delete lake “${l.name}”?`,
                            description: "Undo (Ctrl+Z) restores it.",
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
            <FacetListSection variant="plain" header={`Routes · ${data.routes.length}`}>
              {data.routes.map((r) => (
                <FacetRow
                  key={r.id}
                  title={r.name ?? r.routeType}
                  subtitle={`${ROUTE_TYPE_LABELS.get(r.routeType) ?? r.routeType}${r.lengthKm ? ` · ${r.lengthKm.toLocaleString()} km` : ""}`}
                  trailing={
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Delete route ${r.name ?? r.routeType}`}
                      onClick={async () => {
                        if (
                          !(await confirmEditorAction({
                            title: `Delete route “${r.name ?? r.routeType}”?`,
                            description: "Undo (Ctrl+Z) restores it.",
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
