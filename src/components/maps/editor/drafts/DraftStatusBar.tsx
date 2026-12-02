"use client";

import { Eye, GitBranch, ShareAndroid, Trash, Upload } from "iconoir-react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { FacetMaterial } from "~/components/ui/facet";

interface DraftStatusBarProps {
  draftName: string;
  sourceName: string;
  /** True when the viewer is a realm admin editing the draft; false for read-only preview links. */
  canEdit: boolean;
  comparingLive: boolean;
  onToggleCompareLive: () => void;
  onOpenLive: () => void;
  onSharePreview?: () => void;
  onPublish?: () => void;
  onDiscard?: () => void;
  busy?: boolean;
}

/**
 * Compact Facet bar announcing an active realm map draft (or read-only preview link)
 * with Compare-with-live toggle and, for editors, Share preview, Publish, and Discard actions.
 */
export function DraftStatusBar({
  draftName,
  sourceName,
  canEdit,
  comparingLive,
  onToggleCompareLive,
  onOpenLive,
  onSharePreview,
  onPublish,
  onDiscard,
  busy = false,
}: DraftStatusBarProps) {
  return (
    <FacetMaterial
      layer="chrome"
      role="status"
      aria-label={canEdit ? `Editing draft ${draftName}` : `Previewing draft ${draftName}`}
      className="facet-chrome-subtle border-separator pointer-events-auto flex flex-wrap items-center gap-2 border-b px-3 py-1.5"
    >
      <Badge variant="secondary" className="gap-1">
        {canEdit ? <GitBranch className="size-3.5" aria-hidden /> : <Eye className="size-3.5" aria-hidden />}
        {canEdit ? "Private draft" : "Read-only preview"}
      </Badge>
      <span className="text-footnote text-label truncate font-medium">{draftName}</span>
      <span className="text-caption-1 text-label-secondary hidden sm:inline">
        {canEdit
          ? `Private copy of ${sourceName}. Players still see the live map.`
          : `Preview of ${sourceName}`}
      </span>
      <div className="ml-auto flex flex-wrap items-center gap-1.5">
        <Button
          variant={comparingLive ? "secondary" : "ghost"}
          size="xs"
          aria-pressed={comparingLive}
          onClick={onToggleCompareLive}
        >
          {comparingLive ? "Hide live borders" : "Compare with live"}
        </Button>
        {canEdit && onSharePreview && (
          <Button variant="ghost" size="xs" onClick={onSharePreview} disabled={busy}>
            <ShareAndroid className="size-3.5" aria-hidden />
            Preview link
          </Button>
        )}
        {canEdit && onPublish && (
          <Button variant="default" size="xs" onClick={onPublish} disabled={busy}>
            <Upload className="size-3.5" aria-hidden />
            Publish…
          </Button>
        )}
        {canEdit && onDiscard && (
          <Button variant="ghost" size="xs" onClick={onDiscard} disabled={busy}>
            <Trash className="size-3.5" aria-hidden />
            Discard
          </Button>
        )}
        <Button variant="ghost" size="xs" onClick={onOpenLive}>
          {canEdit ? "Live map" : "View live map"}
        </Button>
      </div>
    </FacetMaterial>
  );
}
