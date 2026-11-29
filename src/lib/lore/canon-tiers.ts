/**
 * The canon tier a page declares in its own wikitext (docs/superpowers/specs/2026-11-20-lore-groundwork-design.md,
 * "Canon tiers"): its own top-level template calls and its own category links, nothing a template adds. Pure.
 */
import { categoryLinks } from "~/lib/wiki-os/api-compat/scan";
import { canonicalizeTitle } from "~/lib/wiki-os/core/title";
import { scanTemplates } from "~/lib/wiki-os/wikitext/template-parser";

export type CanonTier = "common_core" | "canon" | "draft" | "future" | "non_canon";
export type BaseTier = Exclude<CanonTier, "common_core">;

/** What a revision's markers say, without the markers themselves. */
export interface Declaration {
  base: BaseTier;
  /** The page is in the Common Core category; it counts only once a steward ratifies it. */
  commonCore: boolean;
}

export interface DeclaredTier extends Declaration {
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

/** A page's record as far as its pending change goes. */
export interface PendingTierRecord extends TierState {
  pendingBaseTier: BaseTier | null;
  pendingCommonCore: "add" | "remove" | null;
}

/** The one change a pending line describes: what the page is now and what the change would make it. */
export interface PendingChange {
  from: CanonTier;
  to: CanonTier;
}

/**
 * The change a page's pending line describes, or null when nothing is pending. A Common Core add or removal
 * outranks a base tier change (one line has room for one): "now to Common Core", "Common Core to the base tier".
 * A base tier change alone is base to base, even when Common Core is ratified.
 */
export function pendingChange(record: PendingTierRecord): PendingChange | null {
  const base = record.pendingBaseTier ?? record.baseTier;
  if (record.pendingCommonCore === "add") return { from: effectiveTier(record), to: "common_core" };
  if (record.pendingCommonCore === "remove") return { from: "common_core", to: base };
  if (record.pendingBaseTier === null) return null;
  return { from: record.baseTier, to: record.pendingBaseTier };
}

export interface TierEditor {
  /** Null when the wiki author can't be mapped to a user. */
  userId: string | null;
  isSteward: boolean;
  /** Ids of the nations this user owns (their country, or a nation whose lore team they are on). */
  ownedNations: readonly string[];
}

/** What the page's record holds before the edit. */
export interface TierState {
  baseTier: BaseTier;
  commonCoreRatified: boolean;
}

/** `carried`: the revision keeps the Common Core marker the previous one declared, so nothing is decided again. */
export type CommonCoreChange =
  | "carried"
  | "none"
  | "ratification_needed"
  | "removed"
  | "removal_pending";

export interface TierDecision {
  base: {
    tier: BaseTier;
    /**
     * `carried`: the revision keeps the tier the previous one declared, so nothing is decided again (a marker that
     * was rejected, or is still pending, stays exactly as it is). `unchanged`: a new declaration of the tier already in
     * force, which withdraws a pending change.
     */
    status: "carried" | "unchanged" | "in_force" | "pending";
    /** Nation ids that still have to accept; empty while pending means the stewards' queue. */
    awaiting: string[];
  };
  commonCore: CommonCoreChange;
}

type Authority = "steward" | "sole_owner" | { awaiting: string[] };

/**
 * What the editor may do with the page's tier. `pageNations` are read from the revision before the edit.
 * An owner of every nation on the page has no one left to wait for, so counts as a sole owner. Anyone else, a
 * stranger or an editor who maps to no user, waits on every nation of the page; a page with no nation has no owner
 * to ask, so only the stewards can rule on it.
 */
function authority(editor: TierEditor, pageNations: readonly string[]): Authority {
  if (editor.isSteward) return "steward";
  if (pageNations.length === 0) return { awaiting: [] };
  const others = pageNations.filter((nation) => !editor.ownedNations.includes(nation));
  return others.length === 0 ? "sole_owner" : { awaiting: others };
}

function commonCoreChange(
  current: TierState | null,
  declaresCommonCore: boolean,
  remembered: boolean,
  isSteward: boolean
): CommonCoreChange {
  if (declaresCommonCore === remembered) return "carried";
  const ratified = current?.commonCoreRatified ?? false;
  if (declaresCommonCore) return ratified ? "none" : "ratification_needed";
  if (!ratified) return "none";
  return isSteward ? "removed" : "removal_pending";
}

/**
 * Whether a revision's declared tier takes effect, waits for the page's other nations, or goes to the stewards
 * (docs/superpowers/specs/2026-11-20-lore-groundwork-design.md, "Effective tier"). `current` is null on a page's
 * first revision. `remembered` is what the previous revision declared: a revision only *changes* the declared tier
 * when it differs from that, so a marker an owner rejected, or one still waiting, is not declared again by the next edit
 * (and an owner's typo fix does not adopt a stranger's pending tag). Pure.
 */
export function decideTierChange(input: {
  current: TierState | null;
  declared: DeclaredTier;
  remembered: Declaration;
  editor: TierEditor;
  pageNations: readonly string[];
}): TierDecision {
  const { current, declared, remembered, editor, pageNations } = input;
  const commonCore = commonCoreChange(
    current,
    declared.commonCore,
    remembered.commonCore,
    editor.isSteward
  );
  const tier = declared.base;
  if (current === null) return { base: { tier, status: "in_force", awaiting: [] }, commonCore };
  if (remembered.base === tier)
    return { base: { tier, status: "carried", awaiting: [] }, commonCore };
  if (current.baseTier === tier)
    return { base: { tier, status: "unchanged", awaiting: [] }, commonCore };

  const who = authority(editor, pageNations);
  if (typeof who === "string")
    return { base: { tier, status: "in_force", awaiting: [] }, commonCore };
  return { base: { tier, status: "pending", awaiting: who.awaiting }, commonCore };
}
