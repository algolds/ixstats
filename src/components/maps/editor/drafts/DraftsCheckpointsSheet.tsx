"use client";

import { useEffect, useRef, useState } from "react";
import type { FeatureCollection } from "geojson";
import { Bookmark, Clock, GitBranch, OpenInWindow, ShareAndroid, Trash, Undo, Upload } from "iconoir-react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { FacetList, FacetListSection, FacetRow } from "~/components/ui/facet-list";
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
import { confirmEditorAction } from "../components/EditorConfirmDialog";
import { invalidateMapViews } from "../hooks/state/geo-invalidation";
import type { EditorPresenceEntry } from "~/lib/maps/map-update-bus";
import type { BBox4 } from "~/server/modules/maps/map-merge";
import type { DraftPreviewScope } from "~/server/modules/maps/map-drafts";

export type DraftsSheetTab = "drafts" | "checkpoints" | "compare";

export interface PreviewTargetDraft {
  id: string;
  name: string;
  draftSlug: string;
  previewScope: DraftPreviewScope;
  previewToken: string | null;
  previewUserIds: string[];
}

interface DraftsCheckpointsSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialTab?: DraftsSheetTab;
  realm: string | undefined;
  /** Currently active draft slug (if editing a draft). */
  activeDraftSlug?: string | null;
  /** Live source realm slug to return to if the active draft is discarded. */
  sourceSlug?: string | null;
  /** Co-editors currently reshaping a nation (soft-lock warning before starting a draft). */
  activeReshapers?: readonly EditorPresenceEntry[];
  /** Whether the viewer holds `map_restore_checkpoint` (founder-only by default). */
  canRestoreCheckpoint?: boolean;
  onOpenDraft: (draftSlug: string) => void;
  onRequestPublish: (draft: { id: string; name: string }) => void;
  onRequestPreviewShare: (draft: PreviewTargetDraft) => void;
  onCompareOverlay: (overlay: FeatureCollection | null, label: string | null) => void;
  onFitBBox: (bbox: BBox4) => void;
  onRestored: () => void;
}

const TABS = [
  { value: "drafts", label: "Drafts" },
  { value: "checkpoints", label: "Checkpoints" },
  { value: "compare", label: "Compare" },
] as const;

const DATE_FMT = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

function DraftsTab({
  realm,
  activeDraftSlug,
  sourceSlug,
  activeReshapers = [],
  onOpenDraft,
  onRequestPublish,
  onRequestPreviewShare,
}: Pick<
  DraftsCheckpointsSheetProps,
  | "realm"
  | "activeDraftSlug"
  | "sourceSlug"
  | "activeReshapers"
  | "onOpenDraft"
  | "onRequestPublish"
  | "onRequestPreviewShare"
>) {
  const notify = useNotify();
  const utils = api.useUtils();
  const [name, setName] = useState("");
  const { data: drafts = [], isLoading } = api.geoEditor.listDrafts.useQuery({ realm });

  const create = api.geoEditor.createDraft.useMutation({
    onSuccess: (created) => {
      setName("");
      void utils.geoEditor.listDrafts.invalidate();
      notify.success(`Created draft “${created.name}”`, "Opening your private copy.");
      onOpenDraft(created.draftSlug);
    },
    onError: (err) => notify.error("Could not create draft", err.message),
  });

  const discardingSlugRef = useRef<string | null>(null);
  const discard = api.geoEditor.discardDraft.useMutation({
    onSuccess: () => {
      const discardedSlug = discardingSlugRef.current;
      discardingSlugRef.current = null;
      notify.success("Draft discarded");
      const fallbackSlug = sourceSlug ?? (realm !== activeDraftSlug ? realm : null);
      if (discardedSlug && discardedSlug === activeDraftSlug && fallbackSlug) {
        onOpenDraft(fallbackSlug);
        return;
      }
      void utils.geoEditor.listDrafts.invalidate();
    },
    onError: (err) => {
      discardingSlugRef.current = null;
      notify.error("Could not discard draft", err.message);
    },
  });

  const startDraft = async () => {
    const trimmed = name.trim();
    if (!trimmed || create.isPending) return;
    if (activeReshapers.length > 0) {
      const names = activeReshapers
        .map((r) => `${r.displayName} (${r.nationName ?? "this map"})`)
        .join(", ");
      const proceed = await confirmEditorAction({
        title:
          activeReshapers.length === 1
            ? `${activeReshapers[0]!.displayName} is reshaping ${activeReshapers[0]!.nationName ?? "this map"}`
            : `${activeReshapers.length} editors are reshaping borders`,
        description: `Active border edits by ${names}. Starting a draft while someone is actively reshaping borders can create merge conflicts when you publish. Start the draft anyway?`,
        confirmLabel: "Start draft anyway",
      });
      if (!proceed) return;
    }
    create.mutate({ realm, name: trimmed });
  };

  return (
    <div className="space-y-4">
      {activeReshapers.length > 0 && (
        <p
          role="status"
          className="border-separator bg-surface-secondary text-caption-1 text-warning rounded-md border px-3 py-2"
        >
          {activeReshapers.length === 1
            ? `${activeReshapers[0]!.displayName} is reshaping ${activeReshapers[0]!.nationName ?? "this map"} right now. Starting a draft now may conflict when published.`
            : `${activeReshapers.map((r) => `${r.displayName} (${r.nationName ?? "a nation"})`).join(", ")} are reshaping right now. Starting a draft now may conflict when published.`}
        </p>
      )}
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void startDraft();
        }}
      >
        <Input
          aria-label="New draft name"
          placeholder="New draft name (e.g. Eastern Continent)"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Button type="submit" disabled={!name.trim() || create.isPending}>
          <GitBranch className="size-4" aria-hidden />
          {create.isPending ? "Creating…" : "New draft"}
        </Button>
      </form>

      {isLoading ? (
        <p className="text-footnote text-label-secondary">Loading drafts…</p>
      ) : drafts.length === 0 ? (
        <p className="text-footnote text-label-secondary">
          No open drafts. Start a draft to prepare big map changes privately before publishing.
        </p>
      ) : (
        <FacetList variant="plain">
          <FacetListSection variant="plain" header={`Open drafts · ${drafts.length}`}>
            {drafts.map((draft) => {
              const isCurrent = draft.draftSlug === activeDraftSlug;
              return (
                <FacetRow
                  key={draft.id}
                  title={draft.name}
                  subtitle={`${draft.byName} · ${DATE_FMT.format(new Date(draft.updatedAt))}`}
                  trailing={
                    <div className="flex items-center gap-1">
                      {isCurrent ? (
                        <Badge variant="secondary">Open now</Badge>
                      ) : (
                        <Button
                          variant="ghost"
                          size="xs"
                          onClick={() => onOpenDraft(draft.draftSlug)}
                        >
                          <OpenInWindow className="size-3.5" aria-hidden />
                          Open
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Share preview of ${draft.name}`}
                        onClick={() => onRequestPreviewShare(draft)}
                      >
                        <ShareAndroid className="size-3.5" aria-hidden />
                      </Button>
                      <Button
                        variant="secondary"
                        size="xs"
                        onClick={() => onRequestPublish({ id: draft.id, name: draft.name })}
                      >
                        <Upload className="size-3.5" aria-hidden />
                        Publish
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Discard ${draft.name}`}
                        disabled={discard.isPending}
                        onClick={async () => {
                          const ok = await confirmEditorAction({
                            title: `Discard draft “${draft.name}”?`,
                            description: "This deletes the private draft copy. The live map is untouched.",
                            confirmLabel: "Discard draft",
                            destructive: true,
                          });
                          if (ok) {
                            discardingSlugRef.current = draft.draftSlug;
                            discard.mutate({ realm, draftId: draft.id });
                          }
                        }}
                      >
                        <Trash className="size-3.5" aria-hidden />
                      </Button>
                    </div>
                  }
                />
              );
            })}
          </FacetListSection>
        </FacetList>
      )}
    </div>
  );
}

function CheckpointsTab({
  realm,
  canRestoreCheckpoint = true,
  onPickCompareCheckpoint,
  onRestored,
}: {
  realm: string | undefined;
  canRestoreCheckpoint?: boolean;
  onPickCompareCheckpoint: (checkpointId: string) => void;
  onRestored: () => void;
}) {
  const notify = useNotify();
  const utils = api.useUtils();
  const [name, setName] = useState("");
  const { data, isLoading } = api.geoEditor.listCheckpoints.useQuery({ realm });

  const create = api.geoEditor.createCheckpoint.useMutation({
    onSuccess: (res) => {
      setName("");
      void utils.geoEditor.listCheckpoints.invalidate();
      notify.success(
        `Saved checkpoint “${res.checkpoint.name}”`,
        res.prunedCount > 0 ? "Oldest checkpoint dropped to keep the 10-checkpoint limit." : undefined
      );
    },
    onError: (err) => notify.error("Could not save checkpoint", err.message),
  });

  const restore = api.geoEditor.restoreCheckpoint.useMutation({
    onSuccess: (res) => {
      invalidateMapViews(utils, { list: true });
      void utils.geoEditor.mapHistory.invalidate();
      void utils.geoEditor.mapUndoState.invalidate();
      notify.success(`Restored “${res.name}”`, "Recorded as one revertable History entry.");
      onRestored();
    },
    onError: (err) => notify.error("Could not restore checkpoint", err.message),
  });

  const remove = api.geoEditor.deleteCheckpoint.useMutation({
    onSuccess: () => {
      void utils.geoEditor.listCheckpoints.invalidate();
      notify.success("Checkpoint deleted");
    },
    onError: (err) => notify.error("Could not delete checkpoint", err.message),
  });

  const items = data?.items ?? [];
  const maxCount = data?.maxCount ?? 10;

  return (
    <div className="space-y-4">
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim() || create.isPending) return;
          create.mutate({ realm, name: name.trim() });
        }}
      >
        <Input
          aria-label="Checkpoint name"
          placeholder="Checkpoint name (e.g. Season 4 baseline)"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Button type="submit" disabled={!name.trim() || create.isPending}>
          <Bookmark className="size-4" aria-hidden />
          {create.isPending ? "Saving…" : "Save"}
        </Button>
      </form>

      <p className="text-caption-1 text-label-secondary">
        {items.length} of {maxCount} checkpoints saved. Saving past {maxCount} drops the oldest checkpoint.
      </p>

      {isLoading ? (
        <p className="text-footnote text-label-secondary">Loading checkpoints…</p>
      ) : items.length === 0 ? (
        <p className="text-footnote text-label-secondary">
          No checkpoints yet. Save one before large map reorganisations.
        </p>
      ) : (
        <FacetList variant="plain">
          <FacetListSection variant="plain" header={`Saved checkpoints · ${items.length}`}>
            {items.map((cp) => (
              <FacetRow
                key={cp.id}
                title={cp.name}
                subtitle={`${cp.byName} · ${DATE_FMT.format(new Date(cp.createdAt))} · ${cp.summary.nationCount} nations`}
                trailing={
                  <div className="flex items-center gap-1">
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => onPickCompareCheckpoint(cp.id)}
                    >
                      Compare
                    </Button>
                    <Button
                      variant="secondary"
                      size="xs"
                      disabled={restore.isPending || !canRestoreCheckpoint}
                      title={
                        canRestoreCheckpoint
                          ? undefined
                          : "Only the realm founder or officers with Restore checkpoints can restore"
                      }
                      onClick={async () => {
                        const ok = await confirmEditorAction({
                          title: `Restore checkpoint “${cp.name}”?`,
                          description:
                            "The live realm map returns to this snapshot. Nations linked to a shape since then stay linked. The restore lands as one History entry you can revert.",
                          confirmLabel: "Restore checkpoint",
                        });
                        if (ok) restore.mutate({ realm, checkpointId: cp.id });
                      }}
                    >
                      <Undo className="size-3.5" aria-hidden />
                      Restore
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Delete checkpoint ${cp.name}`}
                      disabled={remove.isPending || !canRestoreCheckpoint}
                      title={
                        canRestoreCheckpoint
                          ? undefined
                          : "Only the realm founder or officers with Restore checkpoints can delete checkpoints"
                      }
                      onClick={async () => {
                        const ok = await confirmEditorAction({
                          title: `Delete checkpoint “${cp.name}”?`,
                          description: "This permanently removes the saved snapshot.",
                          confirmLabel: "Delete checkpoint",
                          destructive: true,
                        });
                        if (ok) remove.mutate({ realm, checkpointId: cp.id });
                      }}
                    >
                      <Trash className="size-3.5" aria-hidden />
                    </Button>
                  </div>
                }
              />
            ))}
          </FacetListSection>
        </FacetList>
      )}
    </div>
  );
}

function CompareTab({
  realm,
  mode,
  onModeChange,
  selectedCheckpointId,
  onSelectCheckpointId,
  onCompareOverlay,
  onFitBBox,
}: {
  realm: string | undefined;
  mode: "checkpoint" | "date";
  onModeChange: (next: "checkpoint" | "date") => void;
  selectedCheckpointId: string;
  onSelectCheckpointId: (id: string) => void;
  onCompareOverlay: (overlay: FeatureCollection | null, label: string | null) => void;
  onFitBBox: (bbox: BBox4) => void;
}) {
  const [dateStr, setDateStr] = useState(() => {
    const d = new Date(Date.now() - 7 * 86_400_000);
    return d.toISOString().slice(0, 10);
  });

  const { data: cpData } = api.geoEditor.listCheckpoints.useQuery({ realm });
  const checkpoints = cpData?.items ?? [];

  const queryInput =
    mode === "checkpoint"
      ? selectedCheckpointId
        ? { realm, checkpointId: selectedCheckpointId }
        : null
      : dateStr
        ? { realm, sinceDate: `${dateStr}T00:00:00.000Z` }
        : null;

  const { data: comparison, isLoading } = api.geoEditor.compareMapState.useQuery(
    queryInput ?? { realm, sinceDate: new Date().toISOString() },
    { enabled: !!queryInput }
  );

  useEffect(() => {
    if (!comparison) return;
    onCompareOverlay(comparison.diff.overlayGeoJSON, comparison.label);
  }, [comparison, onCompareOverlay]);

  const cpOptions: readonly (readonly [string, string])[] = [
    ["", "Choose a checkpoint…"],
    ...checkpoints.map((cp) => [cp.id, cp.name] as const),
  ];

  return (
    <div className="space-y-4">
      <SegmentedControl
        aria-label="Compare against"
        fullWidth
        size="sm"
        value={mode}
        onValueChange={onModeChange}
        options={[
          { value: "checkpoint", label: "Checkpoint" },
          { value: "date", label: "Past date" },
        ]}
      />

      {mode === "checkpoint" ? (
        <ValueSelect
          aria-label="Checkpoint to compare"
          value={selectedCheckpointId}
          onValueChange={onSelectCheckpointId}
          options={cpOptions}
        />
      ) : (
        <div className="flex items-center gap-2">
          <Clock className="text-label-secondary size-4 shrink-0" aria-hidden />
          <Input
            type="date"
            aria-label="Compare since date"
            value={dateStr}
            onChange={(e) => setDateStr(e.target.value)}
          />
        </div>
      )}

      {comparison && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant="secondary">+{comparison.diff.counts.added} added</Badge>
            <Badge variant="secondary">~{comparison.diff.counts.changed} changed</Badge>
            <Badge variant="secondary">−{comparison.diff.counts.removed} removed</Badge>
          </div>
          <Button variant="ghost" size="xs" onClick={() => onCompareOverlay(null, null)}>
            Hide dashed borders
          </Button>
        </div>
      )}

      {isLoading ? (
        <p className="text-footnote text-label-secondary">Comparing borders…</p>
      ) : comparison && comparison.diff.items.length === 0 ? (
        <p className="text-footnote text-label-secondary">No differences found between then and today.</p>
      ) : comparison ? (
        <FacetList variant="plain">
          <FacetListSection variant="plain" header={`Differences · ${comparison.diff.items.length}`}>
            {comparison.diff.items.map((item) => (
              <FacetRow
                key={item.key}
                title={item.name}
                subtitle={[
                  item.kind,
                  item.status,
                  item.areaDeltaSqKm !== null
                    ? `${item.areaDeltaSqKm >= 0 ? "+" : ""}${item.areaDeltaSqKm.toLocaleString()} km²`
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
                onClick={() => item.bbox && onFitBBox(item.bbox)}
              />
            ))}
          </FacetListSection>
        </FacetList>
      ) : (
        <p className="text-footnote text-label-secondary">
          Pick a checkpoint or date to overlay its borders dashed over today&apos;s map.
        </p>
      )}
    </div>
  );
}

function DraftsCheckpointsBody({
  initialTab,
  realm,
  activeDraftSlug,
  sourceSlug,
  activeReshapers,
  canRestoreCheckpoint,
  onOpenChange,
  onOpenDraft,
  onRequestPublish,
  onRequestPreviewShare,
  onCompareOverlay,
  onFitBBox,
  onRestored,
}: Omit<DraftsCheckpointsSheetProps, "open"> & { initialTab: DraftsSheetTab }) {
  const [nav, setNav] = useState<{
    tab: DraftsSheetTab;
    compareMode: "checkpoint" | "date";
    compareCpId: string;
  }>({
    tab: initialTab,
    compareMode: "date",
    compareCpId: "",
  });

  return (
    <div className="space-y-4 p-4">
      <SegmentedControl
        aria-label="Drafts and checkpoints section"
        fullWidth
        size="sm"
        asTabs
        options={TABS}
        value={nav.tab}
        onValueChange={(tab) => setNav((prev) => ({ ...prev, tab }))}
      />
      {nav.tab === "drafts" && (
        <DraftsTab
          realm={realm}
          activeDraftSlug={activeDraftSlug}
          sourceSlug={sourceSlug}
          activeReshapers={activeReshapers}
          onOpenDraft={(slug) => {
            onOpenChange(false);
            onOpenDraft(slug);
          }}
          onRequestPublish={(draft) => {
            onOpenChange(false);
            onRequestPublish(draft);
          }}
          onRequestPreviewShare={onRequestPreviewShare}
        />
      )}
      {nav.tab === "checkpoints" && (
        <CheckpointsTab
          realm={realm}
          canRestoreCheckpoint={canRestoreCheckpoint}
          onPickCompareCheckpoint={(id) =>
            setNav({ tab: "compare", compareMode: "checkpoint", compareCpId: id })
          }
          onRestored={() => {
            onOpenChange(false);
            onRestored();
          }}
        />
      )}
      {nav.tab === "compare" && (
        <CompareTab
          realm={realm}
          mode={nav.compareMode}
          onModeChange={(compareMode) => setNav((prev) => ({ ...prev, compareMode }))}
          selectedCheckpointId={nav.compareCpId}
          onSelectCheckpointId={(compareCpId) => setNav((prev) => ({ ...prev, compareCpId }))}
          onCompareOverlay={onCompareOverlay}
          onFitBBox={onFitBBox}
        />
      )}
    </div>
  );
}

/**
 * Sheet for Batch 2: manage private realm map drafts, save/restore checkpoints (max 10),
 * and compare today's borders against a checkpoint or past date with dashed overlays.
 */
export function DraftsCheckpointsSheet({
  open,
  onOpenChange,
  initialTab = "drafts",
  realm,
  activeDraftSlug,
  sourceSlug,
  activeReshapers,
  canRestoreCheckpoint,
  onOpenDraft,
  onRequestPublish,
  onRequestPreviewShare,
  onCompareOverlay,
  onFitBBox,
  onRestored,
}: DraftsCheckpointsSheetProps) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto" size="wide">
        <SheetHeader>
          <SheetTitle>Drafts &amp; checkpoints</SheetTitle>
          <SheetDescription>
            Prepare large map changes privately in drafts, snapshot checkpoints, or compare against past borders.
          </SheetDescription>
        </SheetHeader>
        {open && (
          <DraftsCheckpointsBody
            key={initialTab}
            initialTab={initialTab}
            realm={realm}
            activeDraftSlug={activeDraftSlug}
            sourceSlug={sourceSlug}
            activeReshapers={activeReshapers}
            canRestoreCheckpoint={canRestoreCheckpoint}
            onOpenChange={onOpenChange}
            onOpenDraft={onOpenDraft}
            onRequestPublish={onRequestPublish}
            onRequestPreviewShare={onRequestPreviewShare}
            onCompareOverlay={onCompareOverlay}
            onFitBBox={onFitBBox}
            onRestored={onRestored}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}
