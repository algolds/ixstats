/**
 * lore-context-service.ts: what a reader sees of a page's lore, its why-chain and its canon tier.
 * It runs on every page view, so a failure in either part degrades that part (no chain, canon) and never throws.
 * The why-chain is cached for a minute; the tier is read every time (a primary-key lookup).
 */
import { pageTier, type PageTier } from "~/lib/wiki-os/services/canon-tier-service";
import { cachedWhyChain, type WhyChainResult } from "~/lib/wiki-os/services/why-chain-service";

export type LoreContext = WhyChainResult & PageTier;

const NO_CHAIN: WhyChainResult = { articleId: null, isHub: false, nations: [], chain: null };
const CANON: PageTier = { tier: "canon", pending: false, pendingFrom: null, pendingTo: null };

function errorMessage(err: Error | string): string {
  return err instanceof Error ? err.message : String(err);
}

export async function loreContext(title: string): Promise<LoreContext> {
  const chain = await cachedWhyChain(title).catch((err: Error) => {
    console.error("[LoreContext] why-chain failed for", title, errorMessage(err));
    return NO_CHAIN;
  });
  const tier =
    chain.articleId === null
      ? CANON
      : await pageTier(chain.articleId).catch((err: Error) => {
          console.error("[LoreContext] tier read failed for", title, errorMessage(err));
          return CANON;
        });
  return { ...chain, ...tier };
}
