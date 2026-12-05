"use client";

import { useEffect, useRef, useState } from "react";
import type { FeatureCollection } from "geojson";
import { WarningTriangle } from "iconoir-react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "~/components/ui/dialog";
import { FacetList, FacetListSection, FacetRow } from "~/components/ui/facet-list";
import { SegmentedControl } from "~/components/ui/segmented-control";
import { useNotify } from "~/hooks/useNotify";
import { api } from "~/trpc/react";
import type { BBox4, MergeChoice } from "~/server/modules/maps/map-merge";

interface PublishDraftDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  realm: string | undefined;
  draftId: string | null;
  draftName: string;
  onConflictOverlay: (overlay: FeatureCollection | null, focusedKey: string | null) => void;
  onFitBBox: (bbox: BBox4) => void;
  onPublished: (draftId: string) => void;
}

const CHOICE_OPTIONS = [
  { value: "draft", label: "Use draft" },
  { value: "live", label: "Keep live" },
] as const;

/**
 * Three-way merge review & publish dialog for a realm map draft:
 * lists untouched draft changes that apply automatically, highlights conflicts on the map for
 * explicit per-feature resolution, and publishes as one revertable History entry.
 */
export function PublishDraftDialog({
  open,
  onOpenChange,
  realm,
  draftId,
  draftName,
  onConflictOverlay,
  onFitBBox,
  onPublished,
}: PublishDraftDialogProps) {
  const notify = useNotify();
  const [choices, setChoices] = useState<Record<string, MergeChoice>>({});
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const hadOverlayRef = useRef(false);

  const { data, isLoading, error } = api.geoEditor.previewDraftMerge.useQuery(
    { realm, draftId: draftId ?? "" },
    { enabled: open && !!draftId }
  );

  useEffect(() => {
    if (!open || !data) {
      if (hadOverlayRef.current) {
        hadOverlayRef.current = false;
        onConflictOverlay(null, null);
      }
      return;
    }
    const geo = data.plan.conflicts.length > 0 ? data.plan.conflictGeoJSON : null;
    hadOverlayRef.current = geo !== null;
    onConflictOverlay(geo, focusedKey);
  }, [open, data, focusedKey, onConflictOverlay]);

  const handleOpenChange = (next: boolean) => {
    if (!next && publish.isPending) return;
    if (!next) {
      setChoices({});
      setFocusedKey(null);
      onConflictOverlay(null, null);
    }
    onOpenChange(next);
  };

  const publish = api.geoEditor.publishDraft.useMutation({
    onSuccess: (res, vars) => {
      onConflictOverlay(null, null);
      notify.success(`Published “${res.name}”`, `${res.touchedCount} map changes applied as one History entry.`);
      onOpenChange(false);
      onPublished(vars.draftId);
    },
    onError: (err) => notify.error("Could not publish draft", err.message),
  });

  const conflicts = data?.plan.conflicts ?? [];
  const cleanChanges = data?.plan.cleanChanges ?? [];
  const unresolvedCount = conflicts.filter((c) => !choices[c.key]).length;
  const canPublish = !!data && unresolvedCount === 0 && !publish.isPending;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Publish “{draftName}”</DialogTitle>
          <DialogDescription>
            Three-way merge against the live map. Untouched draft changes apply automatically; choose which version wins for any conflicts. The result lands as one revertable History entry.
          </DialogDescription>
        </DialogHeader>

        {isLoading && <p className="text-footnote text-label-secondary py-4">Checking changes against live map…</p>}
        {error && <p className="text-footnote text-destructive py-4">{error.message}</p>}

        {data && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="secondary">{cleanChanges.length} ready to apply</Badge>
              {conflicts.length > 0 ? (
                <Badge variant="destructive" className="gap-1">
                  <WarningTriangle className="size-3.5" aria-hidden />
                  {conflicts.length} conflict{conflicts.length === 1 ? "" : "s"}
                </Badge>
              ) : (
                <Badge variant="secondary">No conflicts</Badge>
              )}
            </div>

            {conflicts.length > 0 && (
              <FacetList variant="plain">
                <FacetListSection variant="plain" header="Resolve conflicts">
                  {conflicts.map((conflict) => {
                    const picked = choices[conflict.key];
                    return (
                      <FacetRow
                        key={conflict.key}
                        title={conflict.name}
                        subtitle={`Live: ${conflict.liveStatus} · Draft: ${conflict.draftStatus}`}
                        trailing={
                          <div className="flex items-center gap-1.5">
                            {conflict.bbox && (
                              <Button
                                variant="ghost"
                                size="xs"
                                onClick={() => {
                                  setFocusedKey(conflict.key);
                                  onFitBBox(conflict.bbox!);
                                }}
                              >
                                Show
                              </Button>
                            )}
                            <SegmentedControl
                              aria-label={`Resolution for ${conflict.name}`}
                              size="sm"
                              options={CHOICE_OPTIONS}
                              value={picked ?? ("" as MergeChoice)}
                              onValueChange={(v) =>
                                setChoices((prev) => ({ ...prev, [conflict.key]: v }))
                              }
                            />
                          </div>
                        }
                      />
                    );
                  })}
                </FacetListSection>
              </FacetList>
            )}

            {cleanChanges.length > 0 && (
              <FacetList variant="plain">
                <FacetListSection variant="plain" header={`Ready to apply · ${cleanChanges.length}`}>
                  {cleanChanges.slice(0, 20).map((item) => (
                    <FacetRow
                      key={item.key}
                      title={item.name}
                      subtitle={`${item.kind} · ${item.status}`}
                      onClick={() => item.bbox && onFitBBox(item.bbox)}
                    />
                  ))}
                  {cleanChanges.length > 20 && (
                    <li className="text-caption-1 text-label-secondary px-4 py-1">
                      +{cleanChanges.length - 20} more changes
                    </li>
                  )}
                </FacetListSection>
              </FacetList>
            )}

            {cleanChanges.length === 0 && conflicts.length === 0 && (
              <p className="text-footnote text-label-secondary">
                This draft has no differences from the live map. Publishing will close the draft cleanly.
              </p>
            )}
          </div>
        )}

        <DialogFooter>
          <Button variant="ghost" disabled={publish.isPending} onClick={() => handleOpenChange(false)}>
            Cancel
          </Button>
          <Button
            disabled={!canPublish}
            onClick={() => {
              if (!draftId) return;
              publish.mutate({ realm, draftId, resolutions: choices });
            }}
          >
            {publish.isPending
              ? "Publishing…"
              : unresolvedCount > 0
                ? `Resolve ${unresolvedCount} conflict${unresolvedCount === 1 ? "" : "s"}`
                : "Publish to live map"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
