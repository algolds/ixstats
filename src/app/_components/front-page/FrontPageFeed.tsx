"use client";

import {
  UnifiedFeedContent,
  type FeedHandlers,
} from "~/components/dashboard/sections/UnifiedFeedContent";
import { useNotify } from "~/hooks/useNotify";
import { feedShareCopy } from "~/lib/thinkpages/share-copy";

const noop = () => {};

/**
 * Rolling unified stream for the signed-out front page: ThinkPages posts, directives,
 * diplomatic events, grouped nation updates, and Wiki edits (excluding achievements). It opens on a
 * short pick; the cards' own member actions open sign-in, so their handlers here do nothing.
 */
export function FrontPageFeed() {
  const notify = useNotify();

  const handleShare = () => {
    if (typeof navigator !== "undefined" && navigator.share) {
      void navigator.share({ ...feedShareCopy("post"), url: window.location.href });
    } else if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(window.location.href);
      notify.success("Link copied");
    }
  };

  const feedHandlers: FeedHandlers = {
    currentUserAccountId: "",
    accounts: [],
    countryId: "",
    isOwner: false,
    onAccountSelectAction: noop,
    onAccountSettingsAction: noop,
    onCreateAccountAction: noop,
    onLikeAction: noop,
    onRepostAction: noop,
    onReactionAction: noop,
    onReplyAction: noop,
    onShareAction: handleShare,
  };

  return (
    <section aria-labelledby="front-page-activity" className="min-w-0">
      <h2 id="front-page-activity" className="text-title-3 text-label mb-3">
        Latest activity
      </h2>
      <UnifiedFeedContent excludeAchievements previewCount={8} {...feedHandlers} />
    </section>
  );
}
