"use client";

import { useCallback, useState } from "react";
import dynamic from "next/dynamic";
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
import type { DraftsSheetTab, PreviewTargetDraft } from "./DraftsCheckpointsSheet";

const DraftsCheckpointsSheet = dynamic(
  () => import("./DraftsCheckpointsSheet").then((m) => m.DraftsCheckpointsSheet),
  { ssr: false }
);
const PublishDraftDialog = dynamic(
  () => import("./PublishDraftDialog").then((m) => m.PublishDraftDialog),
  { ssr: false }
);
const DraftPreviewDialog = dynamic(
  () => import("./DraftPreviewDialog").then((m) => m.DraftPreviewDialog),
  { ssr: false }
);

interface UseEditorDraftsOptions {
  isWorldMode: boolean;
  canRestoreCheckpoint?: boolean;
  map: MapLibreMap | null | undefined;
  activeReshapers?: readonly EditorPresenceEntry[];
  onFitBBox: (bbox: BBox4) => void;
  onMapChanged: () => void;
  confirmNavigate?: () => Promise<boolean>;
}

interface OverlayState {
  comparingLive: boolean;
  compare: { geo: FeatureCollection; label: string } | null;
  conflict: { geo: FeatureCollection; focusedKey: string | null } | null;
}

function withCompareOverlay(
  prev: OverlayState,
  overlay: FeatureCollection | null,
  label: string | null
): OverlayState {
  const nextGeo = overlay && label ? overlay : null;
  const nextLabel = overlay && label ? label : null;
  const curGeo = prev.compare ? prev.compare.geo : null;
  const curLabel = prev.compare ? prev.compare.label : null;
  if (!prev.comparingLive && curGeo === nextGeo && curLabel === nextLabel) return prev;
  return {
    ...prev,
    comparingLive: false,
    compare: nextGeo && nextLabel ? { geo: nextGeo, label: nextLabel } : null,
  };
}

function withConflictOverlay(
  prev: OverlayState,
  overlay: FeatureCollection | null,
  focusedKey: string | null
): OverlayState {
  const curGeo = prev.conflict ? prev.conflict.geo : null;
  const curKey = prev.conflict ? prev.conflict.focusedKey : null;
  if (curGeo === overlay && curKey === (overlay ? focusedKey : null)) return prev;
  return {
    ...prev,
    conflict: overlay ? { geo: overlay, focusedKey } : null,
  };
}

/**
 * Manages Batch 2 state for `MapEditorOverlay`: active draft context, Compare-with-live toggle,
 * dashed comparison & merge-conflict overlays, Drafts/Checkpoints/Compare sheet, and Publish/Preview dialogs.
 */
export function useEditorDrafts({
  isWorldMode,
  canRestoreCheckpoint = true,
  map,
  activeReshapers,
  onFitBBox,
  onMapChanged,
  confirmNavigate,
}: UseEditorDraftsOptions) {
  const realm = useMapRealm();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const notify = useNotify();
  const utils = api.useUtils();

  const [sheet, setSheet] = useState<{ open: boolean; tab: DraftsSheetTab }>({
    open: false,
    tab: "drafts",
  });
  const [overlays, setOverlays] = useState<OverlayState>({
    comparingLive: false,
    compare: null,
    conflict: null,
  });
  const [targets, setTargets] = useState<{
    publish: { id: string; name: string } | null;
    preview: PreviewTargetDraft | null;
  }>({
    publish: null,
    preview: null,
  });

  const { data: draftContext } = api.geoEditor.draftContext.useQuery(
    { realm },
    { enabled: isWorldMode }
  );

  const { data: liveComparison } = api.geoEditor.compareDraftToLive.useQuery(
    { realm },
    { enabled: isWorldMode && !!draftContext && overlays.comparingLive }
  );

  const activeCompareGeo =
    overlays.comparingLive && liveComparison
      ? liveComparison.diff.overlayGeoJSON
      : (overlays.compare?.geo ?? null);

  useMapCompareOverlay({
    map,
    compareGeoJSON: activeCompareGeo,
    conflictGeoJSON: overlays.conflict?.geo ?? null,
    focusedConflictKey: overlays.conflict?.focusedKey ?? null,
  });

  const navigateToRealm = (targetSlug: string, skipConfirm = false) => {
    const go = () => {
      const next = new URLSearchParams(searchParams.toString());
      next.set("realm", targetSlug);
      next.delete("preview");
      router.push(`${pathname}?${next.toString()}`);
    };
    if (skipConfirm || !confirmNavigate) {
      go();
      return;
    }
    void confirmNavigate().then((ok) => {
      if (ok) go();
    });
  };

  const discard = api.geoEditor.discardDraft.useMutation({
    onSuccess: () => {
      notify.success("Draft discarded");
      void utils.geoEditor.listDrafts.invalidate();
      if (draftContext) navigateToRealm(draftContext.sourceSlug, true);
    },
    onError: (err) => notify.error("Could not discard draft", err.message),
  });

  const openSheet = (tab: DraftsSheetTab) => {
    setSheet({ open: true, tab });
  };

  const handleCompareOverlay = useCallback(
    (overlay: FeatureCollection | null, label: string | null) => {
      setOverlays((prev) => withCompareOverlay(prev, overlay, label));
    },
    []
  );

  const handleConflictOverlay = useCallback(
    (overlay: FeatureCollection | null, focusedKey: string | null) => {
      setOverlays((prev) => withConflictOverlay(prev, overlay, focusedKey));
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
          comparingLive={overlays.comparingLive}
          onToggleCompareLive={() =>
            setOverlays((prev) => ({
              ...prev,
              compare: null,
              comparingLive: !prev.comparingLive,
            }))
          }
          onOpenLive={() => navigateToRealm(draftContext.sourceSlug)}
          onSharePreview={
            draftContext.canEdit
              ? () =>
                  setTargets((prev) => ({
                    ...prev,
                    preview: {
                      id: draftContext.draftId,
                      name: draftContext.name,
                      draftSlug: draftContext.draftSlug,
                      previewScope: draftContext.previewScope,
                      previewToken: draftContext.previewToken,
                      previewUserIds: draftContext.previewUserIds,
                    },
                  }))
              : undefined
          }
          onPublish={
            draftContext.canEdit
              ? () =>
                  setTargets((prev) => ({
                    ...prev,
                    publish: { id: draftContext.draftId, name: draftContext.name },
                  }))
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
      {overlays.compare && (
        <FacetMaterial
          layer="chrome"
          role="status"
          aria-label={`Comparing map against ${overlays.compare.label}`}
          className="facet-chrome-subtle border-separator pointer-events-auto flex items-center gap-2 border-b px-3 py-1"
        >
          <Badge variant="secondary">Dashed overlay</Badge>
          <span className="text-caption-1 text-label truncate">
            Comparing against {overlays.compare.label}
          </span>
          <div className="ml-auto flex items-center gap-1">
            <Button variant="ghost" size="xs" onClick={() => openSheet("compare")}>
              Differences
            </Button>
            <Button
              variant="ghost"
              size="xs"
              onClick={() => setOverlays((prev) => ({ ...prev, compare: null }))}
            >
              Clear
            </Button>
          </div>
        </FacetMaterial>
      )}
    </>
  );

  const dialogs = isWorldMode ? (
    <>
      {sheet.open && (
        <DraftsCheckpointsSheet
          open={sheet.open}
          onOpenChange={(open) => setSheet((prev) => ({ ...prev, open }))}
          initialTab={sheet.tab}
          realm={realm}
          activeDraftSlug={draftContext?.draftSlug ?? null}
          sourceSlug={draftContext?.sourceSlug ?? null}
          activeReshapers={activeReshapers}
          canRestoreCheckpoint={canRestoreCheckpoint}
          onOpenDraft={navigateToRealm}
          onRequestPublish={(draft) => setTargets((prev) => ({ ...prev, publish: draft }))}
          onRequestPreviewShare={(draft) => setTargets((prev) => ({ ...prev, preview: draft }))}
          onCompareOverlay={handleCompareOverlay}
          onFitBBox={onFitBBox}
          onRestored={onMapChanged}
        />
      )}
      {targets.publish && (
        <PublishDraftDialog
          open={!!targets.publish}
          onOpenChange={(open) => {
            if (!open) setTargets((prev) => ({ ...prev, publish: null }));
          }}
          realm={realm}
          draftId={targets.publish?.id ?? null}
          draftName={targets.publish?.name ?? ""}
          onConflictOverlay={handleConflictOverlay}
          onFitBBox={onFitBBox}
          onPublished={(publishedId) => {
            void utils.geoEditor.listDrafts.invalidate();
            onMapChanged();
            if (draftContext && publishedId === draftContext.draftId) {
              navigateToRealm(draftContext.sourceSlug, true);
            }
          }}
        />
      )}
      {targets.preview && (
        <DraftPreviewDialog
          open={!!targets.preview}
          onOpenChange={(open) => {
            if (!open) setTargets((prev) => ({ ...prev, preview: null }));
          }}
          realm={realm}
          draft={targets.preview}
          onUpdated={() => {
            void utils.geoEditor.listDrafts.invalidate();
            void utils.geoEditor.draftContext.invalidate();
          }}
        />
      )}
    </>
  ) : null;

  return { openSheet, banner, dialogs };
}
