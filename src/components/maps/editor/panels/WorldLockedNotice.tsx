"use client";

import Link from "next/link";
import { Signal } from "~/components/ui/signal";
import { realmManageHref } from "~/lib/maps/realm-world-editor";

interface WorldLockedNoticeProps {
  lockReason: "claims" | "archived";
  pendingClaims: number;
  approvedClaims: number;
  /** The viewer can open the realm's Claims section (it exists for the founder and the Claims power only) */
  canReviewClaims: boolean;
  realmSlug: string | null;
}

/** Why the world can't be applied right now. A preview can still be made and tuned. */
export function WorldLockedNotice({
  lockReason,
  pendingClaims,
  approvedClaims,
  canReviewClaims,
  realmSlug,
}: WorldLockedNoticeProps) {
  if (lockReason === "archived") return <Signal tone="warning" title="This realm is archived" />;
  return (
    <Signal tone="warning" title="Claims lock this world">
      <p>
        {pendingClaims} pending, {approvedClaims} approved
      </p>
      {canReviewClaims && realmSlug && (
        <Link className="text-tint underline" href={realmManageHref(realmSlug, "claims")}>
          Review claims
        </Link>
      )}
    </Signal>
  );
}
