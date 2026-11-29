"use client";
// The canon tier changes waiting on the viewer: owners accept or reject a base tier change on a page their nation
// shares, and lore stewards approve or decline the rest (a Common Core change, or one no nation is waiting on).

import { useState } from "react";
import Link from "next/link";
import { Button } from "~/components/ui/button";
import { FacetList, FacetListSection, FacetRow } from "~/components/ui/facet-list";
import { useNotify } from "~/hooks/useNotify";
import type { TierQueueItem } from "~/lib/wiki-os/services/canon-tier-service";
import { readerLinkPath } from "~/lib/wiki-os/wiki-link-target";
import { useWikiAuth } from "~/lib/wiki-os/use-wiki-auth";
import { api } from "~/trpc/react";
import { TIER_LABELS } from "~/components/wiki-os/reader/CanonTierBadge";
import { TierNoteDialog } from "~/components/wiki-os/reader/TierNoteDialog";
import { loreTitle } from "~/components/wiki-os/reader/use-lore-context";
import { InspectorEmpty, InspectorLoading } from "./InspectorSection";

type Mode = "reject" | "approve" | "decline";

interface Ruling {
  item: TierQueueItem;
  mode: Mode;
}

const DIALOGS: Record<Mode, { title: string; description: string; confirm: string }> = {
  reject: {
    title: "Reject this tier change",
    description: "Say why in a few words. The stewards will see it.",
    confirm: "Send rejection",
  },
  approve: {
    title: "Approve this tier change",
    description: "Add a note if it helps. It is optional.",
    confirm: "Approve change",
  },
  decline: {
    title: "Decline this tier change",
    description: "Add a note if it helps. It is optional.",
    confirm: "Decline change",
  },
};

function describeRow(item: TierQueueItem, from: string, to: string): string {
  const parts = [`${from} to ${to}`];
  if (item.byName) parts.push(`Requested by ${item.byName}`);
  if (item.awaitingNationNames.length > 0) {
    parts.push(`Waiting on ${item.awaitingNationNames.join(", ")}`);
  }
  return `${parts.join(". ")}.`;
}

interface QueueRowProps {
  item: TierQueueItem;
  from: TierQueueItem["currentTier"];
  to: TierQueueItem["currentTier"];
  busy: boolean;
  onAccept: () => void;
  onOpen: (mode: Mode) => void;
}

function QueueRow({ item, from, to, busy, onAccept, onOpen }: QueueRowProps) {
  const href = readerLinkPath(item.title, "ixwiki");
  const name = item.title.replace(/_/g, " ");
  // Accept and Reject act on the base tier change; a Common Core change is the stewards' to rule on
  const ownerPair = item.viewerOwnsAwaiting && from !== "common_core" && to !== "common_core";

  return (
    <FacetRow
      title={
        href ? (
          <Link href={href} className="hover:text-tint hover:underline">
            {name}
          </Link>
        ) : (
          name
        )
      }
      subtitle={describeRow(item, TIER_LABELS[from], TIER_LABELS[to])}
      trailing={
        <span className="flex flex-wrap items-center justify-end gap-2">
          {ownerPair && (
            <>
              <Button size="sm" disabled={busy} onClick={onAccept}>
                Accept
              </Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => onOpen("reject")}>
                Reject
              </Button>
            </>
          )}
          {item.forSteward && (
            <>
              <Button size="sm" disabled={busy} onClick={() => onOpen("approve")}>
                Approve
              </Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => onOpen("decline")}>
                Decline
              </Button>
            </>
          )}
        </span>
      }
    />
  );
}

export function CanonTierQueue() {
  const notify = useNotify();
  const { isSignedIn } = useWikiAuth();
  const utils = api.useUtils();
  const [ruling, setRuling] = useState<Ruling | null>(null);
  const [note, setNote] = useState("");
  const { data: queue, isLoading } = api.wikios.tierQueue.useQuery(undefined, {
    enabled: isSignedIn,
    staleTime: 60_000,
  });

  // The note belongs to one decision: it is cleared when a dialog opens and when it closes
  const openRuling = (next: Ruling) => {
    setNote("");
    setRuling(next);
  };
  const closeRuling = () => {
    setNote("");
    setRuling(null);
  };

  const done = {
    onSuccess: (_result: void, variables: { articleId: string }) => {
      closeRuling();
      const title = queue?.find((item) => item.articleId === variables.articleId)?.title;
      if (title) void utils.wikios.loreContext.invalidate({ title: loreTitle(title) });
      void utils.wikios.tierQueue.invalidate();
    },
    onError: (error: { message: string }) => notify.error("Tier change not saved", error.message),
  };
  const accept = api.wikios.acceptTier.useMutation(done);
  const reject = api.wikios.rejectTier.useMutation(done);
  const rule = api.wikios.stewardRuleTier.useMutation(done);
  const busy = accept.isPending || reject.isPending || rule.isPending;
  const reason = note.trim();

  if (!isSignedIn) return <InspectorEmpty ok={false}>Sign in to see tier changes.</InspectorEmpty>;
  if (isLoading) return <InspectorLoading>Loading tier changes...</InspectorLoading>;
  // A row with nothing pending has no change to show
  const rows = (queue ?? []).flatMap((item) =>
    item.pendingFrom && item.pendingTo ? [{ item, from: item.pendingFrom, to: item.pendingTo }] : []
  );
  if (rows.length === 0) return <InspectorEmpty>Nothing is waiting for you.</InspectorEmpty>;

  const send = () => {
    if (!ruling) return;
    const { articleId } = ruling.item;
    if (ruling.mode === "reject") reject.mutate({ articleId, note: reason });
    else rule.mutate({ articleId, accept: ruling.mode === "approve", note: reason || undefined });
  };
  const copy = ruling ? DIALOGS[ruling.mode] : DIALOGS.reject;

  return (
    <>
      <FacetList variant="plain">
        <FacetListSection variant="plain" aria-label="Canon tier changes">
          {rows.map(({ item, from, to }) => (
            <QueueRow
              key={item.articleId}
              item={item}
              from={from}
              to={to}
              busy={busy}
              onAccept={() => accept.mutate({ articleId: item.articleId })}
              onOpen={(mode) => openRuling({ item, mode })}
            />
          ))}
        </FacetListSection>
      </FacetList>
      <TierNoteDialog
        open={ruling !== null}
        onOpenChange={(open) => !open && closeRuling()}
        title={copy.title}
        description={copy.description}
        note={note}
        onNoteChange={setNote}
        confirmLabel={copy.confirm}
        confirmDisabled={busy || (ruling?.mode === "reject" && reason === "")}
        onConfirm={send}
      />
    </>
  );
}
