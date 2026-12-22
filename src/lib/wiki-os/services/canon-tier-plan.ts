/**
 * canon-tier-plan.ts: a page's canon tier record as plain values, and what one decided revision changes in it. Pure:
 * canon-tier-service.ts reads and writes the rows.
 */
import {
  effectiveTier,
  type BaseTier,
  type DeclaredTier,
  type TierDecision,
  type TierEditor,
  type TierState,
} from "~/lib/lore/canon-tiers";

const BASE_TIERS: readonly BaseTier[] = ["canon", "draft", "future", "non_canon"];

type EventKind =
  | "declared"
  | "in_force"
  | "accepted"
  | "rejected"
  | "ratified"
  | "removed"
  | "grandfathered"
  | "steward_ruled";

export interface PendingEvent {
  kind: EventKind;
  fromTier: string | null;
  toTier: string | null;
  note?: string;
}

/** The columns of `lore_page_tiers` that a revision or an action changes. */
export interface TierFields {
  baseTier: BaseTier;
  commonCoreRatified: boolean;
  ratifiedById: string | null;
  ratifiedAt: Date | null;
  pendingBaseTier: BaseTier | null;
  pendingAwaiting: string[];
  pendingCommonCore: "add" | "remove" | null;
  pendingRevisionId: string | null;
  pendingById: string | null;
  pendingMwAuthor: string | null;
  /** What the last revision read declared, whatever was decided about it (see `LorePageTier.lastDeclaredBase`). */
  lastDeclaredBase: BaseTier | null;
  lastDeclaredCommonCore: boolean | null;
}

export interface TierRow extends Omit<
  TierFields,
  "baseTier" | "pendingBaseTier" | "pendingCommonCore" | "lastDeclaredBase"
> {
  articleId: string;
  baseTier: string;
  pendingBaseTier: string | null;
  pendingCommonCore: string | null;
  lastRevisionId: string | null;
  lastDeclaredBase: string | null;
}

function asBaseTier(value: string): BaseTier {
  return BASE_TIERS.find((tier) => tier === value) ?? "canon";
}

export function fieldsOf(row: TierRow): TierFields {
  return {
    baseTier: asBaseTier(row.baseTier),
    commonCoreRatified: row.commonCoreRatified,
    ratifiedById: row.ratifiedById,
    ratifiedAt: row.ratifiedAt,
    pendingBaseTier: row.pendingBaseTier === null ? null : asBaseTier(row.pendingBaseTier),
    pendingAwaiting: row.pendingAwaiting,
    pendingCommonCore:
      row.pendingCommonCore === "add" || row.pendingCommonCore === "remove"
        ? row.pendingCommonCore
        : null,
    pendingRevisionId: row.pendingRevisionId,
    pendingById: row.pendingById,
    pendingMwAuthor: row.pendingMwAuthor,
    lastDeclaredBase: row.lastDeclaredBase === null ? null : asBaseTier(row.lastDeclaredBase),
    lastDeclaredCommonCore: row.lastDeclaredCommonCore,
  };
}

export const NO_RECORD: TierFields = {
  baseTier: "canon",
  commonCoreRatified: false,
  ratifiedById: null,
  ratifiedAt: null,
  pendingBaseTier: null,
  pendingAwaiting: [],
  pendingCommonCore: null,
  pendingRevisionId: null,
  pendingById: null,
  pendingMwAuthor: null,
  lastDeclaredBase: null,
  lastDeclaredCommonCore: null,
};

export interface RevisionContext {
  revisionId: string;
  editor: TierEditor;
  mwAuthor: string | null;
}

export interface Plan {
  next: TierFields;
  events: PendingEvent[];
}

export function clearBasePending(fields: TierFields): void {
  fields.pendingBaseTier = null;
  fields.pendingAwaiting = [];
  if (fields.pendingCommonCore === null) clearPendingSource(fields);
}

/** Forgets who declared the pending change, once nothing is pending. */
function clearPendingSource(fields: TierFields): void {
  fields.pendingRevisionId = null;
  fields.pendingById = null;
  fields.pendingMwAuthor = null;
}

function planBase(
  prev: TierFields,
  next: TierFields,
  decision: TierDecision["base"],
  firstRevision: boolean,
  events: PendingEvent[]
): boolean {
  const { tier, status, awaiting } = decision;
  if (status === "carried") return false;
  if (status === "unchanged") {
    if (prev.pendingBaseTier !== null) {
      clearBasePending(next);
      events.push({ kind: "declared", fromTier: prev.baseTier, toTier: tier, note: "withdrawn" });
    }
    return false;
  }
  if (status === "in_force") {
    next.baseTier = tier;
    clearBasePending(next);
    // A new canon page with no marker is the default; only a tier worth recording gets an event.
    if (!firstRevision || tier !== "canon") {
      events.push({
        kind: "in_force",
        fromTier: firstRevision ? null : prev.baseTier,
        toTier: tier,
      });
    }
    return false;
  }
  if (prev.pendingBaseTier === tier) return false;
  next.pendingBaseTier = tier;
  next.pendingAwaiting = awaiting;
  events.push({ kind: "declared", fromTier: prev.baseTier, toTier: tier });
  return true;
}

function planCommonCore(
  prev: TierFields,
  next: TierFields,
  change: TierDecision["commonCore"],
  events: PendingEvent[]
): boolean {
  if (change === "carried") return false;
  if (change === "none") {
    // The declaration this pending change answered is gone.
    if (prev.pendingCommonCore !== null) {
      next.pendingCommonCore = null;
      events.push({ kind: "declared", fromTier: null, toTier: null, note: "withdrawn" });
    }
    return false;
  }
  if (change === "removed") {
    next.commonCoreRatified = false;
    next.ratifiedById = null;
    next.ratifiedAt = null;
    next.pendingCommonCore = null;
    events.push({ kind: "removed", fromTier: "common_core", toTier: next.baseTier });
    return false;
  }
  const wanted = change === "ratification_needed" ? "add" : "remove";
  if (prev.pendingCommonCore === wanted) return false;
  next.pendingCommonCore = wanted;
  events.push(
    wanted === "add"
      ? { kind: "declared", fromTier: effectiveTier(prev), toTier: "common_core" }
      : { kind: "declared", fromTier: "common_core", toTier: next.baseTier }
  );
  return true;
}

/** What a decided revision changes in the page's record, and the events that say so. */
export function planRevision(
  prev: TierFields,
  decision: TierDecision,
  firstRevision: boolean,
  who: RevisionContext
): Plan {
  const next: TierFields = { ...prev, pendingAwaiting: [...prev.pendingAwaiting] };
  const events: PendingEvent[] = [];
  const baseDeclared = planBase(prev, next, decision.base, firstRevision, events);
  const coreDeclared = planCommonCore(prev, next, decision.commonCore, events);

  const anyPending = next.pendingBaseTier !== null || next.pendingCommonCore !== null;
  if (!anyPending) {
    next.pendingAwaiting = [];
    clearPendingSource(next);
  } else if (baseDeclared || coreDeclared) {
    next.pendingRevisionId = who.revisionId;
    next.pendingById = who.editor.userId;
    next.pendingMwAuthor = who.editor.userId === null ? who.mwAuthor : null;
  }
  return { next, events };
}

export function eventRows(articleId: string, events: PendingEvent[], who: RevisionContext) {
  return events.map((event) => ({
    articleId,
    kind: event.kind,
    fromTier: event.fromTier,
    toTier: event.toTier,
    revisionId: who.revisionId,
    actorUserId: who.editor.userId,
    mwAuthor: who.editor.userId === null ? who.mwAuthor : null,
    note: event.note ?? null,
  }));
}

/**
 * The page's state before the edit: its record; else what its previous revision declared (the markers already in force
 * before the first-run scan); else nothing for a page's first revision. A previous revision that is named but missing
 * has declared nothing we can read, so the page counts as canon and any change waits for the stewards.
 */
export function stateBefore(
  row: TierRow | null,
  parentDeclared: DeclaredTier | null,
  firstRevision: boolean
): TierState | null {
  if (row)
    return { baseTier: asBaseTier(row.baseTier), commonCoreRatified: row.commonCoreRatified };
  if (parentDeclared) return { baseTier: parentDeclared.base, commonCoreRatified: false };
  return firstRevision ? null : { baseTier: "canon", commonCoreRatified: false };
}
