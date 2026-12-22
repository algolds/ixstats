/**
 * src/lib/wiki-os/core/intelligent-lore-cache.ts
 *
 * Titles a wiki said it does not have, remembered for 30 minutes so the batch reader does not ask again.
 */

import { Cache } from "~/lib/cache/cache";
import { type WikiSource } from "~/lib/wiki-os/config";
import { sameTitle } from "~/lib/wiki-os/core/title";

const missingPagesCache = new Cache<boolean>({
  defaultTtlMs: 30 * 60 * 1000,
  maxSize: 2000,
  namespace: "missing-page",
});

const keyOf = (wiki: WikiSource, title: string) => `${wiki}:${title.toLowerCase().trim()}`;

export const intelligentLoreCache = {
  isKnownMissingPage: (wiki: WikiSource, title: string): boolean =>
    missingPagesCache.get(keyOf(wiki, title)) === true,

  markMissingPage(wiki: WikiSource, title: string): void {
    missingPagesCache.set(keyOf(wiki, title), true);
  },

  /** Forget that `title` (any spelling) is missing: the page was just written, moved or deleted. */
  async evictTitle(wiki: WikiSource, title: string): Promise<void> {
    for (const key of missingPagesCache.keys())
      if (key.startsWith(`${wiki}:`) && sameTitle(key.slice(wiki.length + 1), title, wiki))
        missingPagesCache.delete(key);
  },
};
