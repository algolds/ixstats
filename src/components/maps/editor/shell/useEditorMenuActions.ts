"use client";

import type { RefObject } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { api } from "~/trpc/react";
import { useNotify } from "~/hooks/useNotify";
import { describeQueuedGeoProfiles } from "~/lib/maps/geo-profile-queue";
import { confirmEditorAction } from "../components/EditorConfirmDialog";
import { useRealmMapDisplay } from "~/components/maps/core/hooks/useRealmMapDisplay";
import type { EditorMapRef } from "../EditorMap";
import type { MapEditorOverlayReturnState } from "../hooks/useMapEditorOverlayState";
import { useGeoJsonTransfer } from "../components/useGeoJsonTransfer";
import type { MenuAction } from "./EditorMoreMenu";

interface MenuHandlers {
  onImport: () => void;
  onShowShortcuts: () => void;
  onOpenDrafts?: () => void;
  onOpenCompare?: () => void;
  onOpenBuildTools?: () => void;
  onOpenContinentCreator?: () => void;
  onOpenTransform?: () => void;
  onOpenTraceImage?: () => void;
  onOpenStyles?: () => void;
  onOpenExportEmbed?: () => void;
  onOpenSync?: () => void;
  onOpenWholeMapExport?: () => void;
  onOpenNotes?: () => void;
}

const round = (value: number, places: number) => Math.round(value * 10 ** places) / 10 ** places;

/** Saves the map's current centre and zoom as the realm's default view. */
function useSaveDefaultView(
  mapRef: RefObject<EditorMapRef | null>,
  editorMap?: MapLibreMap | null
) {
  const notify = useNotify();
  const utils = api.useUtils();
  const save = api.realms.map.updateSettings.useMutation({
    onSuccess: () => {
      notify.success("Default view saved", "The realm's map now opens here.");
      void utils.realms.map.display.invalidate();
    },
    onError: (error) => notify.error("Could not save the default view", error.message),
  });
  return (realm: string) => {
    const map = editorMap ?? mapRef.current?.getMap();
    if (!map) return;
    const center = map.getCenter().wrap();
    save.mutate({
      realm,
      defaultView: {
        center: [round(center.lng, 4), Math.max(-85, Math.min(85, round(center.lat, 4)))],
        zoom: round(map.getZoom(), 2),
      },
    });
  };
}

/** Asks before a generated network takes the place of the nation's own: its delete is in no history. */
function confirmReplaceRoutes({ allFeatures }: MapEditorOverlayReturnState["editor"]) {
  const count = allFeatures.filter((f) => f.type === "route").length;
  const now = count > 0 ? ` (${count} ${count === 1 ? "route" : "routes"} now)` : "";
  return confirmEditorAction({
    title: "Replace this nation's routes?",
    description: `All of its routes and hubs are deleted, hand-drawn ones too${now}. A new rail and highway network between its cities takes their place. This can't be undone.`,
    confirmLabel: "Replace routes",
    destructive: true,
    focusCancel: true,
  });
}

/** Site-admin actions on the active nation; empty without one. */
function useAdminActions(state: MapEditorOverlayReturnState): MenuAction[] {
  const notify = useNotify();
  const {
    isAdmin,
    activeCountryId: countryId,
    generateTransport,
    recalculateGeo,
    simplifyAll,
    editor,
  } = state;
  if (!isAdmin || !countryId) return [];
  const run = (failTitle: string, task: () => Promise<string>) =>
    void task().then(
      (message) => notify.success(message),
      (error: Error) => notify.error(failTitle, error.message)
    );
  const actions: MenuAction[] = [
    {
      id: "transport",
      label: "Generate transport…",
      disabled: generateTransport.isPending,
      onSelect: async () => {
        if (!(await confirmReplaceRoutes(editor))) return;
        run("Could not generate transport", async () => {
          const r = await generateTransport.mutateAsync({
            countryId,
            routeTypes: ["rail", "highway"],
            clearExisting: true,
          });
          return `Generated ${r.routesCreated} routes (${r.totalLengthKm} km)`;
        });
      },
    },
    {
      id: "recalc",
      label: "Recalculate geo profile",
      disabled: recalculateGeo.isPending,
      onSelect: () =>
        run("Could not recalculate", async () =>
          describeQueuedGeoProfiles(await recalculateGeo.mutateAsync({ countryId }))
        ),
    },
  ];
  if (editor.allFeatures.some((f) => f.type === "subdivision")) {
    actions.push({
      id: "simplify",
      label: "Simplify all regions",
      disabled: simplifyAll.isPending,
      onSelect: () =>
        run("Could not simplify", async () => {
          const r = await simplifyAll.mutateAsync({ countryId, targetVerticesPerProvince: 100 });
          return `Simplified ${r.updated} of ${r.total} regions (${r.reduction}% fewer points)`;
        }),
    });
  }
  return actions;
}

/** The ⋯ menu's items: import, export, realm labels and default view, shortcuts, and the site-admin group. */
export function useEditorMenuActions(
  state: MapEditorOverlayReturnState,
  mapRef: RefObject<EditorMapRef | null>,
  handlers: MenuHandlers,
  editorMap?: MapLibreMap | null
): { items: MenuAction[]; adminItems: MenuAction[] } {
  const { editor, isWorldMode, activeCountryId } = state;
  const display = useRealmMapDisplay();
  const saveView = useSaveDefaultView(mapRef, editorMap);
  const { exportGeoJSON } = useGeoJsonTransfer(editor, state.countryInfo?.name);
  const adminItems = useAdminActions(state);
  const hasNation = !isWorldMode || !!activeCountryId;
  const realmSlug = display?.canEdit && !display.isIxnay ? display.realmSlug : null;

  const items: MenuAction[] = [];
  const canImportRealm = !realmSlug || Boolean(display?.mapPowers?.map_import);
  if (hasNation || (realmSlug && canImportRealm)) {
    items.push({ id: "import", label: "Import…", onSelect: handlers.onImport });
  }
  if (hasNation)
    items.push({ id: "export-geojson", label: "Export GeoJSON", onSelect: exportGeoJSON });
  if (handlers.onOpenWholeMapExport) {
    items.push({
      id: "export-whole-geojson",
      label: "Export whole map (GeoJSON)",
      onSelect: handlers.onOpenWholeMapExport,
    });
  }
  if (handlers.onOpenExportEmbed) {
    items.push({
      id: "export-embed",
      label: "Export & embed…",
      onSelect: handlers.onOpenExportEmbed,
    });
  }
  if (isWorldMode && display?.canEdit) {
    if (handlers.onOpenNotes) {
      items.push({ id: "map-notes", label: "Map notes…", onSelect: handlers.onOpenNotes });
    }
    if (handlers.onOpenSync) {
      items.push({ id: "sync-control", label: "Sync & control…", onSelect: handlers.onOpenSync });
    }
    if (handlers.onOpenStyles) {
      items.push({ id: "map-styles", label: "Map styles…", onSelect: handlers.onOpenStyles });
    }
    if (handlers.onOpenBuildTools) {
      items.push({
        id: "build-map",
        label: "Build map tools…",
        onSelect: handlers.onOpenBuildTools,
      });
    }
    if (handlers.onOpenContinentCreator) {
      items.push({
        id: "continent-creator",
        label: "Continent creator…",
        onSelect: handlers.onOpenContinentCreator,
      });
    }
    if (handlers.onOpenTransform) {
      items.push({
        id: "transform-nations",
        label: "Transform nations…",
        onSelect: handlers.onOpenTransform,
      });
    }
    if (handlers.onOpenTraceImage) {
      items.push({
        id: "trace-image",
        label: "Trace reference image…",
        onSelect: handlers.onOpenTraceImage,
      });
    }
    if (handlers.onOpenDrafts) {
      items.push({
        id: "drafts-checkpoints",
        label: "Drafts & checkpoints…",
        onSelect: handlers.onOpenDrafts,
      });
    }
    if (handlers.onOpenCompare) {
      items.push({
        id: "compare-map",
        label: "Compare with past…",
        onSelect: handlers.onOpenCompare,
      });
    }
  }
  if (isWorldMode && realmSlug) {
    items.push({
      id: "default-view",
      label: "Save current view as default",
      onSelect: () => saveView(realmSlug),
    });
  }
  items.push({ id: "shortcuts", label: "Keyboard shortcuts", onSelect: handlers.onShowShortcuts });
  return { items, adminItems };
}
