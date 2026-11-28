"use client";
// What the lore index says about the page being edited: where it sits on a nation's chain (or that it does not),
// and a pending canon tier change, which an owner of an awaiting nation can accept or reject here.

import { useState } from "react";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "~/components/ui/dialog";
import { Textarea } from "~/components/ui/textarea";
import { useNotify } from "~/hooks/useNotify";
import type { CanonTier } from "~/lib/lore/canon-tiers";
import { useWikiAuth } from "~/lib/wiki-os/use-wiki-auth";
import { api } from "~/trpc/react";
import { ChainLinks } from "~/components/wiki-os/reader/WhyChainLine";
import { TIER_LABELS } from "~/components/wiki-os/reader/CanonTierBadge";
import { useLoreContext } from "~/components/wiki-os/reader/use-lore-context";

const MAX_NOTE = 500;

function notConnectedText(nations: { name: string }[]): string {
  if (nations.length === 0) return "This page isn't linked from any nation's main page yet.";
  const names = nations.map((nation) => nation.name).join(" or ");
  return `This page isn't linked from ${names}'s main page yet. Link to it from a page on the chain.`;
}

interface PendingTierProps {
  articleId: string;
  title: string;
  current: CanonTier;
  requested: CanonTier | null;
}

/** The pending change's line for everyone, with Accept and Reject for an owner of an awaiting nation. */
function PendingTier({ articleId, title, current, requested }: PendingTierProps) {
  const notify = useNotify();
  const { isSignedIn } = useWikiAuth();
  const utils = api.useUtils();
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState("");
  // The queue says whether the viewer owns an awaiting nation (a steward's queue holds other rows too)
  const { data: queue } = api.wikios.tierQueue.useQuery(undefined, {
    enabled: isSignedIn,
    staleTime: 60_000,
  });
  const row = queue?.find((item) => item.articleId === articleId);
  const canRule = row?.viewerOwnsAwaiting === true;

  const done = {
    onSuccess: () => {
      setRejecting(false);
      setNote("");
      void utils.wikios.loreContext.invalidate({ title });
      void utils.wikios.tierQueue.invalidate();
    },
    onError: (error: { message: string }) => notify.error("Tier change not saved", error.message),
  };
  const accept = api.wikios.acceptTier.useMutation(done);
  const reject = api.wikios.rejectTier.useMutation(done);
  const reason = note.trim();

  return (
    <div className="flex flex-wrap items-center gap-2">
      <span>
        {requested
          ? `Tier change waiting: ${TIER_LABELS[current]} to ${TIER_LABELS[requested]}`
          : "Tier change waiting."}
      </span>
      {canRule && (
        <>
          <Button
            size="sm"
            disabled={accept.isPending}
            onClick={() => accept.mutate({ articleId })}
          >
            Accept
          </Button>
          <Button size="sm" variant="outline" onClick={() => setRejecting(true)}>
            Reject
          </Button>
          <Dialog open={rejecting} onOpenChange={setRejecting}>
            <DialogContent className="max-w-md gap-4 p-5">
              <DialogHeader>
                <DialogTitle className="text-headline">Reject this tier change</DialogTitle>
                <DialogDescription>
                  Say why in a few words. The stewards will see it.
                </DialogDescription>
              </DialogHeader>
              <Textarea
                value={note}
                maxLength={MAX_NOTE}
                onChange={(event) => setNote(event.target.value)}
                aria-label="Reason"
              />
              <DialogFooter>
                <Button
                  disabled={reason === "" || reject.isPending}
                  onClick={() => reject.mutate({ articleId, note: reason })}
                >
                  Send rejection
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </>
      )}
    </div>
  );
}

export function EditorLorePanel({ title }: { title: string }) {
  const { data } = useLoreContext(title);
  if (!data || data.articleId === null) return null;
  const showChain = !data.isHub && data.chain !== null;
  const showNotice = !data.isHub && data.chain === null;
  if (!showChain && !showNotice && !data.pending) return null;

  return (
    <div className="border-separator text-label-secondary text-footnote flex flex-col gap-1 border-b px-4 py-2">
      {showChain && data.chain && <ChainLinks chain={data.chain} />}
      {showNotice && <p className="m-0">{notConnectedText(data.nations)}</p>}
      {data.pending && (
        <PendingTier
          articleId={data.articleId}
          title={title}
          current={data.tier}
          requested={data.requested}
        />
      )}
    </div>
  );
}
