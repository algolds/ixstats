/**
 * lore-context-service.ts: what a reader sees of a page's lore, its why-chain and its canon tier.
 * It runs on every page view, so a failure in either part degrades that part (no chain, canon) and never throws.
 */
import { pageTier, type PageTier } from "~/lib/wiki-os/services/canon-tier-service";
import { whyChain, type WhyChainResult } from "~/lib/wiki-os/services/why-chain-service";

export type LoreContext = WhyChainResult & PageTier;

const NO_CHAIN: WhyChainResult = { articleId: null, isHub: false, nations: [], chain: null };
const CANON: PageTier = { tier: "canon", pending: false };

export async function loreContext(title: string): Promise<LoreContext> {
  const chain = await whyChain(title).catch(() => NO_CHAIN);
  const tier =
    chain.articleId === null ? CANON : await pageTier(chain.articleId).catch(() => CANON);
  return { ...chain, ...tier };
}
