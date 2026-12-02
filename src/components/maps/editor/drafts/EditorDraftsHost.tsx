"use client";

import { useCallback, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { FeatureCollection } from "geojson";
import type { Map as MapLibreMap } from "maplibre-gl";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { FacetMaterial } from "~/components/ui/facet";
import { useMapRealm } from "~/components/maps/core/MapRealmContext";
import { useNotify } from "~/hooks/useNotify";
import { api } from "~/trpc/react";
import { confirmEditorAction } from "../components/EditorConfirmDialog";
import { useMapCompareOverlay } from "../hooks/useMapCompareOverlay";
import type { BBox4 } from "~/server/modules/maps/map-merge";
import type { EditorPresenceEntry } from "~/lib/maps/map-update-bus";
import { DraftStatusBar } from "./DraftStatusBar";
import { DraftPreviewDialog } from "./DraftPreviewDialog";
import { PublishDraftDialog } from "./PublishDraftDialog";
import {
  DraftsCheckpointsSheet,
  type DraftsSheetTab,
  type PreviewTargetDraft,
} from "./DraftsCheckpointsSheet";

interface UseEditorDraftsOptions {
  isWorldMode: boolean;
  map: MapLibreMap | null | undefined;
  activeReshapers?: readonly EditorPresenceEntry[];
  onFitBBox: (bbox: BBox4) => void;
  onMapChanged: () => void;
}

/**
 * Manages Batch 2 state for `MapEditorOverlay`: active draft context, Compare-with-live toggle,
 * dashed comparison & merge-conflict overlays, Drafts/Checkpoints/Compare sheet, and Publish/Preview dialogs.
 */
export function useEditorDrafts({
  isWorldMode,
  map,
  activeReshapers,
  onFitBBox,
  onMapChanged,
}: UseEditorDraftsOptions) {
  const realm = useMapRealm();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const notify = useNotify();
  const utils = api.useUtils();

  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetTab, setSheetTab] = useState<DraftsSheetTab>("drafts");
  const [comparingLive, setComparingLive] = useState(false);
  const [compareOverlay, setCompareOverlay] = useState<{
    geo: FeatureCollection;
    label: string;
  } | null>(null);
  const [conflictOverlay, setConflictOverlay] = useState<{
    geo: FeatureCollection;
    focusedKey: string | null;
  } | null>(null);
  const [publishTarget, setPublishTarget] = useState<{ id: string; name: string } | null>(null);
  const [previewTarget, setPreviewTarget] = useState<PreviewTargetDraft | null>(null);

  const { data: draftContext } = api.geoEditor.draftContext.useQuery(
    { realm },
    { enabled: isWorldMode }
  );

  const { data: liveComparison } = api.geoEditor.compareDraftToLive.useQuery(
    { realm },
    { enabled: isWorldMode && !!draftContext && comparingLive }
  );

  const activeCompareGeo =
    comparingLive && liveComparison
      ? liveComparison.diff.overlayGeoJSON
      : (compareOverlay?.geo ?? null);

  useMapCompareOverlay({
    map,
    compareGeoJSON: activeCompareGeo,
    conflictGeoJSON: conflictOverlay?.geo ?? null,
    focusedConflictKey: conflictOverlay?.focusedKey ?? null,
  });

  const navigateToRealm = useCallback(
    (targetSlug: string) => {
      const next = new URLSearchParams(searchParams.toString());
      next.set("realm", targetSlug);
      next.delete("preview");
      router.push(`${pathname}?${next.toString()}`);
    },
    [pathname, router, searchParams]
  );

  const discard = api.geoEditor.discardDraft.useMutation({
    onSuccess: () => {
      notify.success("Draft discarded");
      void utils.geoEditor.listDrafts.invalidate();
      if (draftContext) navigateToRealm(draftContext.sourceSlug);
    },
    onError: (err) => notify.error("Could not discard draft", err.message),
  });

  const openSheet = useCallback((tab: DraftsSheetTab) => {
    setSheetTab(tab);
    setSheetOpen(true);
  }, []);

  const handleCompareOverlay = useCallback(
    (overlay: FeatureCollection | null, label: string | null) => {
      setComparingLive(false);
      setCompareOverlay(overlay && label ? { geo: overlay, label } : null);
    },
    []
  );

  const handleConflictOverlay = useCallback(
    (overlay: FeatureCollection | null, focusedKey: string | null) => {
      setConflictOverlay(overlay ? { geo: overlay, focusedKey } : null);
    },
    []
  );

  const banner = (
    <>
      {draftContext && (
        <DraftStatusBar
          draftName={draftContext.name}
          sourceName={draftContext.sourceName}
          canEdit={draftContext.canEdit}
          comparingLive={comparingLive}
          onToggleCompareLive={() => {
            setCompareOverlay(null);
            setComparingLive((v) => !v);
          }}
          onOpenLive={() => navigateToRealm(draftContext.sourceSlug)}
          onSharePreview={
            draftContext.canEdit
              ? () =>
                  setPreviewTarget({
                    id: draftContext.draftId,
                    name: draftContext.name,
                    draftSlug: draftContext.draftSlug,
                    previewScope: draftContext.previewScope,
                    previewToken: draftContext.previewToken,
                    previewUserIds: draftContext.previewUserIds,
                  })
              : undefined
          }
          onPublish={
            draftContext.canEdit
              ? () => setPublishTarget({ id: draftContext.draftId, name: draftContext.name })
              : undefined
          }
          onDiscard={
            draftContext.canEdit
              ? async () => {
                  const ok = await confirmEditorAction({
                    title: `Discard draft “${draftContext.name}”?`,
                    description: "This deletes the private draft copy. The live map is untouched.",
                    confirmLabel: "Discard draft",
                    destructive: true,
                  });
                  if (ok) discard.mutate({ realm, draftId: draftContext.draftId });
                }
              : undefined
          }
          busy={discard.isPending}
        />
      )}
      {compareOverlay && (
        <FacetMaterial
          layer="chrome"
          role="status"
          aria-label={`Comparing map against ${compareOverlay.label}`}
          className="facet-chrome-subtle border-separator pointer-events-auto flex items-center gap-2 border-b px-3 py-1"
        >
          <Badge variant="secondary">Dashed overlay</Badge>
          <span className="text-caption-1 text-label truncate">
            Comparing against {compareOverlay.label}
          </span>
          <div className="ml-auto flex items-center gap-1">
            <Button variant="ghost" size="xs" onClick={() => openSheet("compare")}>
              Differences
            </Button>
            <Button variant="ghost" size="xs" onClick={() => setCompareOverlay(null)}>
              Clear
            </Button>
          </div>
        </FacetMaterial>
      )}
    </>
  );

  const dialogs = isWorldMode ? (
    <>
      <DraftsCheckpointsSheet
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        initialTab={sheetTab}
        realm={realm}
        activeDraftSlug={draftContext?.draftSlug ?? null}
        activeReshapers={activeReshapers}
        onOpenDraft={navigateToRealm}
        onRequestPublish={(draft) => setPublishTarget(draft)}
        onRequestPreviewShare={(draft) => setPreviewTarget(draft)}
        onCompareOverlay={handleCompareOverlay}
        onFitBBox={onFitBBox}
        onRestored={onMapChanged}
      />
      <PublishDraftDialog
        open={!!publishTarget}
        onOpenChange={(open) => {
          if (!open) setPublishTarget(null);
        }}
        realm={realm}
        draftId={publishTarget?.id ?? null}
        draftName={publishTarget?.name ?? ""}
        onConflictOverlay={handleConflictOverlay}
        onFitBBox={onFitBBox}
        onPublished={() => {
          void utils.geoEditor.listDrafts.invalidate();
          onMapChanged();
          if (draftContext) navigateToRealm(draftContext.sourceSlug);
        }}
      />
      <DraftPreviewDialog
        open={!!previewTarget}
        onOpenChange={(open) => {
          if (!open) setPreviewTarget(null);
        }}
        realm={realm}
        draft={previewTarget}
        onUpdated={() => {
          void utils.geoEditor.listDrafts.invalidate();
          void utils.geoEditor.draftContext.invalidate();
        }}
      />
    </>
  ) : null;

  return { openSheet, banner, dialogs };
}
