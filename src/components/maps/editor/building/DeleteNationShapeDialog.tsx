"use client";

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
import { useNotify } from "~/hooks/useNotify";
import { api } from "~/trpc/react";
import { invalidateMapViews } from "../hooks/state/geo-invalidation";

interface DeleteNationShapeDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  realm: string | undefined;
  featureId: string;
  displayName: string;
  onDeleted: () => void;
}

/**
 * Confirmation dialog for deleting a nation's shape:
 * lists every city and place that becomes unlinked, reassures that the nation record stays
 * (under Needs attention), and performs the delete as one revertable History entry.
 */
export function DeleteNationShapeDialog({
  open,
  onOpenChange,
  realm,
  featureId,
  displayName,
  onDeleted,
}: DeleteNationShapeDialogProps) {
  const notify = useNotify();
  const utils = api.useUtils();

  const {
    data: preview,
    isLoading,
    isError,
    error,
  } = api.geoEditor.inspectDeleteNationShape.useQuery({ realm, featureId }, { enabled: open });

  const del = api.geoEditor.deleteNationShape.useMutation({
    onSuccess: (res) => {
      invalidateMapViews(utils, { list: true });
      void utils.geoEditor.mapHistory.invalidate();
      void utils.geoEditor.mapUndoState.invalidate();
      notify.success(
        `Deleted shape for “${displayName}”`,
        res.countryPreserved
          ? "The nation record stays under Needs attention. Undo (Ctrl+Z) restores everything."
          : "Undo (Ctrl+Z) restores the shape."
      );
      onOpenChange(false);
      onDeleted();
    },
    onError: (err) => notify.error("Could not delete nation shape", err.message),
  });

  const unlinkedPlaces = preview
    ? [
        ...preview.cities.map((c) => `${c.name} (City)`),
        ...preview.pois.map((p) => `${p.name} (Place)`),
        ...preview.peaks.map((p) => `${p.name} (Peak)`),
        ...preview.storyPins.map((p) => `${p.name} (Story pin)`),
      ]
    : [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[80vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <WarningTriangle className="text-destructive size-5 shrink-0" aria-hidden />
            Delete shape for “{displayName}”?
          </DialogTitle>
          <DialogDescription>
            The nation&apos;s shape and regions are removed. The nation record itself stays intact (shapeless, listed under Needs attention), and this entire action is one revertable History entry.
          </DialogDescription>
        </DialogHeader>

        {isLoading ? (
          <p className="text-footnote text-label-secondary py-2">Checking regions and places inside…</p>
        ) : isError ? (
          <p role="alert" className="text-footnote text-destructive py-2">
            Could not inspect affected regions and places: {error?.message ?? "Unknown error"}
          </p>
        ) : preview ? (
          <div className="space-y-3 py-1">
            <div className="flex flex-wrap gap-1.5">
              <Badge variant="secondary">
                {preview.regionCount} region{preview.regionCount === 1 ? "" : "s"} removed
              </Badge>
              <Badge variant="secondary">
                {unlinkedPlaces.length} place{unlinkedPlaces.length === 1 ? "" : "s"} unlinked
              </Badge>
            </div>

            {unlinkedPlaces.length > 0 && (
              <div className="border-separator bg-fill-4/40 max-h-40 space-y-1 overflow-y-auto rounded-md border p-2.5">
                <p className="text-caption-1 text-label-secondary font-medium">
                  Cities and places that will become unlinked:
                </p>
                <ul className="text-footnote text-label space-y-0.5">
                  {unlinkedPlaces.map((label, i) => (
                    <li key={`${i}:${label}`}>• {label}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        ) : null}

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            disabled={isLoading || isError || !preview || del.isPending}
            onClick={() => del.mutate({ realm, featureId })}
          >
            {del.isPending ? "Deleting…" : "Delete shape"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
