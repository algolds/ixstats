"use client";
// A small badge for a page that is not plain canon: Draft, Future, Non-canon, or Common Core once ratified.

import { Badge, type BadgeTone } from "~/components/ui/badge";
import type { CanonTier } from "~/lib/lore/canon-tiers";
import { useLoreContext } from "./use-lore-context";

export const TIER_LABELS: Record<CanonTier, string> = {
  common_core: "Common Core",
  canon: "Canon",
  draft: "Draft",
  future: "Future",
  non_canon: "Non-canon",
};

const TIER_TONES: Record<Exclude<CanonTier, "canon">, BadgeTone> = {
  common_core: "secondary",
  draft: "warning",
  future: "info",
  non_canon: "default",
};

export function CanonTierBadge({ tier }: { tier: CanonTier }) {
  if (tier === "canon") return null;
  return <Badge variant={TIER_TONES[tier]}>{TIER_LABELS[tier]}</Badge>;
}

/** The badge of an IxWiki page, from its lore context; nothing while loading or for a sister wiki. */
export function PageTierBadge({ title, source }: { title: string; source?: string | null }) {
  const { data } = useLoreContext(title, source);
  return data ? <CanonTierBadge tier={data.tier} /> : null;
}
