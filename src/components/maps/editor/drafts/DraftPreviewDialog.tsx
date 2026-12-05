"use client";

import { useState } from "react";
import { Copy, Refresh } from "iconoir-react";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { SegmentedControl } from "~/components/ui/segmented-control";
import { useNotify } from "~/hooks/useNotify";
import { withBasePath } from "~/lib/base-path";
import { api } from "~/trpc/react";
import type { DraftPreviewScope } from "~/server/modules/maps/map-drafts";

interface PreviewDraftInfo {
  id: string;
  name: string;
  draftSlug: string;
  previewScope: DraftPreviewScope;
  previewToken: string | null;
  previewUserIds: string[];
}

interface DraftPreviewDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  realm: string | undefined;
  draft: PreviewDraftInfo | null;
  onUpdated?: () => void;
}

const SCOPE_OPTIONS = [
  { value: "off", label: "Off (admins only)" },
  { value: "users", label: "Chosen players" },
  { value: "realm", label: "Whole realm" },
] as const;

function DraftPreviewBody({
  realm,
  draft,
  onClose,
  onUpdated,
}: {
  realm: string | undefined;
  draft: PreviewDraftInfo;
  onClose: () => void;
  onUpdated?: () => void;
}) {
  const notify = useNotify();
  const [scope, setScope] = useState<DraftPreviewScope>(draft.previewScope);
  const [usersText, setUsersText] = useState(draft.previewUserIds.join(", "));
  const [previewPath, setPreviewPath] = useState<string | null>(
    draft.previewToken
      ? `/maps?realm=${encodeURIComponent(draft.draftSlug)}&preview=${encodeURIComponent(draft.previewToken)}`
      : null
  );

  const update = api.geoEditor.updateDraftPreview.useMutation({
    onSuccess: (res) => {
      setScope(res.previewScope);
      setPreviewPath(res.previewPath);
      notify.success("Preview sharing updated");
      onUpdated?.();
    },
    onError: (err) => notify.error("Could not update preview sharing", err.message),
  });

  const save = (regenerateToken = false) => {
    const userIds = usersText
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    update.mutate({
      realm,
      draftId: draft.id,
      scope,
      userIds: scope === "users" ? userIds : undefined,
      regenerateToken,
    });
  };

  const resolvedPath = previewPath ? withBasePath(previewPath) : null;
  const fullUrl =
    resolvedPath && typeof window !== "undefined"
      ? `${window.location.origin}${resolvedPath}`
      : resolvedPath;

  const copyLink = async () => {
    if (!fullUrl) return;
    try {
      await navigator.clipboard.writeText(fullUrl);
      notify.success("Preview link copied");
    } catch {
      notify.error("Could not copy link");
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>Share preview of “{draft.name}”</DialogTitle>
        <DialogDescription>
          Preview links open a read-only view of this draft. Players can compare it against the live map, but cannot edit.
        </DialogDescription>
      </DialogHeader>
      <div className="space-y-4">
        <div className="space-y-1.5">
          <span className="text-footnote text-label-secondary block">Who can open the preview</span>
          <SegmentedControl
            aria-label="Preview audience"
            fullWidth
            size="sm"
            options={SCOPE_OPTIONS}
            value={scope}
            onValueChange={setScope}
          />
        </div>

        {scope === "users" && (
          <div className="space-y-1.5">
            <label htmlFor="draft-preview-users" className="text-footnote text-label-secondary block">
              Allowed player IDs (comma or space separated)
            </label>
            <Input
              id="draft-preview-users"
              value={usersText}
              onChange={(e) => setUsersText(e.target.value)}
              placeholder="user_2abc…, user_2def…"
            />
          </div>
        )}

        {previewPath && scope !== "off" && (
          <div className="space-y-1.5">
            <span className="text-footnote text-label-secondary block">Read-only preview link</span>
            <div className="flex items-center gap-2">
              <Input readOnly value={fullUrl ?? previewPath} aria-label="Preview URL" />
              <Button variant="secondary" size="sm" onClick={() => void copyLink()}>
                <Copy className="size-4" aria-hidden />
                Copy
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Regenerate preview link"
                disabled={update.isPending}
                onClick={() => save(true)}
              >
                <Refresh className="size-4" aria-hidden />
              </Button>
            </div>
          </div>
        )}
      </div>
      <DialogFooter>
        <Button variant="ghost" onClick={onClose}>
          Close
        </Button>
        <Button onClick={() => save(false)} disabled={update.isPending}>
          {update.isPending ? "Saving…" : "Save sharing"}
        </Button>
      </DialogFooter>
    </>
  );
}

/** Configures read-only preview links for a private realm map draft. */
export function DraftPreviewDialog({
  open,
  onOpenChange,
  realm,
  draft,
  onUpdated,
}: DraftPreviewDialogProps) {
  if (!draft) return null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DraftPreviewBody
          key={`${draft.id}:${draft.previewScope}:${draft.previewToken ?? ""}`}
          realm={realm}
          draft={draft}
          onClose={() => onOpenChange(false)}
          onUpdated={onUpdated}
        />
      </DialogContent>
    </Dialog>
  );
}
