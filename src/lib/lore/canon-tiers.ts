/**
 * The canon tier a page declares in its own wikitext (docs/superpowers/specs/2026-11-20-lore-groundwork-design.md,
 * "Canon tiers"): its own top-level template calls and its own category links, nothing a template adds. Pure.
 */
import { categoryLinks } from "~/lib/wiki-os/api-compat/scan";
import { canonicalizeTitle } from "~/lib/wiki-os/core/title";
import { scanTemplates } from "~/lib/wiki-os/wikitext/template-parser";

export type CanonTier = "common_core" | "canon" | "draft" | "future" | "non_canon";
export type BaseTier = Exclude<CanonTier, "common_core">;

export interface DeclaredTier {
  base: BaseTier;
  /** The page is in the Common Core category; it counts only once a steward ratifies it. */
  commonCore: boolean;
  /** The markers found, as written (template names, then categories), in page order. */
  markers: string[];
}

/** Lowest tier first: when markers conflict, the earliest entry here that matches wins. */
const BASE_TIERS_LOWEST_FIRST: readonly BaseTier[] = ["non_canon", "future", "draft", "canon"];

/** Template names (normalised) per tier. A new marker is a one-line change here. */
const TEMPLATE_MARKERS: Readonly<Record<Exclude<BaseTier, "canon">, readonly string[]>> = {
  non_canon: ["noncanon", "abandonlore"],
  future: ["futurelore"],
  draft: ["wip"],
};

/** A nation's WIP variant: any name ending in " WIP" ("Urcea WIP", "Kir WIP"). */
const WIP_SUFFIX = / wip$/;

const COMMON_CORE_CATEGORY = "Category:Common Core";

/** A template name as markers compare it: trimmed, underscores as spaces, lower case. */
function normalisedName(name: string): string {
  return name.replace(/_/g, " ").trim().toLowerCase();
}

function templateTier(name: string): BaseTier | null {
  const key = normalisedName(name);
  if (TEMPLATE_MARKERS.non_canon.includes(key)) return "non_canon";
  if (TEMPLATE_MARKERS.future.includes(key)) return "future";
  if (TEMPLATE_MARKERS.draft.includes(key) || WIP_SUFFIX.test(key)) return "draft";
  return null;
}

/**
 * The tier a page's own wikitext declares. `resolveTemplate` maps a template name to its redirect target
 * (identity by default). No marker means canon; with several, the lowest tier wins.
 */
export function declaredTier(
  wikitext: string,
  resolveTemplate: (name: string) => string = (name) => name
): DeclaredTier {
  const markers: string[] = [];
  const tiers = new Set<BaseTier>();
  for (const template of scanTemplates(wikitext).templates) {
    const name = resolveTemplate(template.name);
    const tier = templateTier(name);
    if (!tier) continue;
    tiers.add(tier);
    markers.push(name.trim());
  }

  let commonCore = false;
  for (const { name } of categoryLinks(wikitext, 500)) {
    if (canonicalizeTitle(`Category:${name}`)?.title !== COMMON_CORE_CATEGORY) continue;
    commonCore = true;
    markers.push(COMMON_CORE_CATEGORY);
  }

  const base = BASE_TIERS_LOWEST_FIRST.find((tier) => tiers.has(tier)) ?? "canon";
  return { base, commonCore, markers };
}

/** The tier in force: Common Core once ratified, whatever other markers the page carries; otherwise its base tier. */
export function effectiveTier(row: { baseTier: BaseTier; commonCoreRatified: boolean }): CanonTier {
  return row.commonCoreRatified ? "common_core" : row.baseTier;
}
