"use client";
// What the lore index says about the page being edited: where it sits on a nation's chain (or that it does not),
// and a pending canon tier change, which an owner of an awaiting nation can accept or reject here and a lore steward
// can approve or decline.

import { useState } from "react";
import { Button } from "~/components/ui/button";
import { useNotify } from "~/hooks/useNotify";
import type { CanonTier } from "~/lib/lore/canon-tiers";
import { useWikiAuth } from "~/lib/wiki-os/use-wiki-auth";
import { api } from "~/trpc/react";
import { ChainLinks } from "~/components/wiki-os/reader/WhyChainLine";
import { TIER_LABELS } from "~/components/wiki-os/reader/CanonTierBadge";
import {
  TIER_DIALOGS,
  TierNoteDialog,
  type TierRulingMode,
} from "~/components/wiki-os/reader/TierNoteDialog";
import { loreTitle, useLoreContext } from "~/components/wiki-os/reader/use-lore-context";

function notConnectedText(nations: { name: string }[]): string {
  if (nations.length === 0) return "This page isn't linked from any nation's main page yet.";
  const names = nations.map((nation) => nation.name).join(" or ");
  return `This page isn't linked from ${names}'s main page yet. Link to it from a page on the chain.`;
}

interface PendingTierProps {
  articleId: string;
  title: string;
  from: CanonTier;
  to: CanonTier;
}

/**
 * The pending change's line for everyone, with Accept and Reject for an owner of an awaiting nation and Approve and
 * Decline for a lore steward (who can rule on any pending change, a Common Core one included).
 */
function PendingTier({ articleId, title, from, to }: PendingTierProps) {
  const notify = useNotify();
  const { isSignedIn } = useWikiAuth();
  const utils = api.useUtils();
  const [ruling, setRuling] = useState<TierRulingMode | null>(null);
  const [note, setNote] = useState("");
  // The queue says whether the viewer owns an awaiting nation or is a steward (a steward's queue holds other rows too)
  const { data: queue } = api.wikios.tierQueue.useQuery(undefined, {
    enabled: isSignedIn,
    staleTime: 60_000,
  });
  const row = queue?.find((item) => item.articleId === articleId);
  // Accept and Reject act on the base tier change; a Common Core change is the stewards' to rule on
  const describesBaseChange = from !== "common_core" && to !== "common_core";
  const canOwnerRule = describesBaseChange && row?.viewerOwnsAwaiting === true;
  const canStewardRule = row?.viewerIsSteward === true;

  const done = {
    onSuccess: () => {
      setRuling(null);
      setNote("");
      void utils.wikios.loreContext.invalidate({ title: loreTitle(title) });
      void utils.wikios.tierQueue.invalidate();
    },
    onError: (error: { message: string }) => notify.error("Tier change not saved", error.message),
  };
  const accept = api.wikios.acceptTier.useMutation(done);
  const reject = api.wikios.rejectTier.useMutation(done);
  const rule = api.wikios.stewardRuleTier.useMutation(done);
  const reason = note.trim();
  const busy = accept.isPending || reject.isPending || rule.isPending;

  // The note belongs to one decision: it is cleared when a dialog opens and when it closes
  const open = (mode: TierRulingMode | null) => {
    setNote("");
    setRuling(mode);
  };
  const send = () => {
    if (ruling === "reject") reject.mutate({ articleId, note: reason });
    else rule.mutate({ articleId, accept: ruling === "approve", note: reason || undefined });
  };
  const copy = TIER_DIALOGS[ruling ?? "reject"];

  return (
    <div className="flex flex-wrap items-center gap-2">
      <span>
        Tier change waiting: {TIER_LABELS[from]} to {TIER_LABELS[to]}
      </span>
      {canOwnerRule && (
        <>
          <Button size="sm" disabled={busy} onClick={() => accept.mutate({ articleId })}>
            Accept
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => open("reject")}>
            Reject
          </Button>
        </>
      )}
      {canStewardRule && (
        <>
          <Button size="sm" disabled={busy} onClick={() => open("approve")}>
            Approve
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => open("decline")}>
            Decline
          </Button>
        </>
      )}
      {(canOwnerRule || canStewardRule) && (
        <TierNoteDialog
          open={ruling !== null}
          onOpenChange={(next) => !next && open(null)}
          title={copy.title}
          description={copy.description}
          note={note}
          onNoteChange={setNote}
          confirmLabel={copy.confirm}
          confirmDisabled={busy || (ruling === "reject" && reason === "")}
          onConfirm={send}
        />
      )}
    </div>
  );
}

export function EditorLorePanel({ title }: { title: string }) {
  const { data } = useLoreContext(title);
  if (!data || data.articleId === null) return null;
  const showChain = !data.isHub && data.chain !== null;
  const showNotice = !data.isHub && data.chain === null;
  const { pendingFrom, pendingTo } = data;
  const showPending = pendingFrom !== null && pendingTo !== null;
  if (!showChain && !showNotice && !showPending) return null;

  return (
    <div className="border-separator text-label-secondary text-footnote flex flex-col gap-1 border-b px-4 py-2">
      {showChain && data.chain && <ChainLinks chain={data.chain} />}
      {showNotice && <p className="m-0">{notConnectedText(data.nations)}</p>}
      {showPending && (
        <PendingTier articleId={data.articleId} title={title} from={pendingFrom} to={pendingTo} />
      )}
    </div>
  );
}
