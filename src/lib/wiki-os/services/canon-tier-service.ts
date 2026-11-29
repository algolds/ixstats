/**
 * canon-tier-service.ts: records the canon tier each IxWiki page declares, whenever a new revision of it is rendered,
 * and holds the owner and steward actions on a change that is not yet in force
 * (docs/superpowers/specs/2026-11-20-lore-groundwork-design.md, "Canon tiers").
 *
 * Every new revision reaches `evaluateTier` through a render (`renderArticle` calls it after every stored render,
 * whatever MediaWiki reported): a classic revision applied by `syncLatestRevision` goes through `importPageRevisions`,
 * which marks the page stale and calls `enqueueRender`; a WikiOS save calls `enqueueRender` from `saveArticle`; the
 * `wiki-render-stale` cron catches anything only marked stale. The rules themselves are pure
 * (`~/lib/lore/canon-tiers`); this file reads and writes.
 *
 * A page with no record yet takes the markers its previous revision declared as its baseline, so an edit before the
 * backfill runs is not made pending by mistake. That is not what the grandfather backfill writes (it takes the newest
 * revision's markers as they stand): the two differ when the newest revision changed a marker, which is why the
 * backfill runs first (docs/systems/lore-canon-tiers.md, runbook). A page's first revision has no baseline: its
 * declared base tier is in force at once.
 *
 * A revision declares a change only when its markers differ from the previous revision's (`lastDeclaredBase`,
 * `lastDeclaredCommonCore`), so a rejected or still pending marker is not declared again by a later edit.
 */
import { TRPCError } from "@trpc/server";
import type { Prisma } from "@prisma/client";
import { db } from "~/server/db";
import { isAdminRole } from "~/lib/auth/admin-rule";
import { isSystemOwner } from "~/lib/auth/system-owner-constants";
import { checkClaimName } from "~/lib/identity/wiki-names";
import { DEFAULT_REALM_ID } from "~/lib/realms/realm-ids";
import {
  declaredTier,
  decideTierChange,
  effectiveTier,
  pendingChange,
  type BaseTier,
  type CanonTier,
  type Declaration,
  type DeclaredTier,
  type TierDecision,
  type TierEditor,
  type TierState,
} from "~/lib/lore/canon-tiers";
import { nationsOf } from "~/lib/lore/page-nations";

const STEWARD_PERMISSION = "lore.steward";
const TEMPLATE_PREFIX = /^template:/i;
const NOTE_LENGTH = 500;
const BASE_TIERS: readonly BaseTier[] = ["canon", "draft", "future", "non_canon"];

export type EvaluateOutcome = "skipped" | "unchanged" | "recorded";

export interface TierQueueItem {
  articleId: string;
  title: string;
  /** The tier in force now. */
  currentTier: CanonTier;
  /** The tier the row asks for: its base tier change, else Common Core being added, else the base tier. */
  requested: CanonTier;
  awaitingNations: string[];
  /** The names of `awaitingNations`, same order; a nation with no default-realm row reads as its id. */
  awaitingNationNames: string[];
  byName: string | null;
  revisionId: string | null;
  /** The viewer is a lore steward: they can approve or decline this row whoever it still waits on. */
  viewerIsSteward: boolean;
  /**
   * The one change to display for the row (`pendingChange`): a Common Core add or removal outranks a base tier
   * change, and a base change is base to base even when Common Core is in force. Unlike `currentTier` (the tier in
   * force) and `requested`, these never read "Common Core to Common Core". Use them for display.
   * Null only for a row with nothing pending.
   */
  pendingFrom: CanonTier | null;
  pendingTo: CanonTier | null;
  /** The viewer owns a nation this change is waiting on, so they can accept or reject it. */
  viewerOwnsAwaiting: boolean;
}

type EventKind =
  | "declared"
  | "in_force"
  | "accepted"
  | "rejected"
  | "ratified"
  | "removed"
  | "grandfathered"
  | "steward_ruled";

interface PendingEvent {
  kind: EventKind;
  fromTier: string | null;
  toTier: string | null;
  note?: string;
}

/** The columns of `lore_page_tiers` that a revision or an action changes. */
interface TierFields {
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

interface TierRow extends Omit<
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

function fieldsOf(row: TierRow): TierFields {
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

const NO_RECORD: TierFields = {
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

// ---------------------------------------------------------------------------
// Who: steward, owned nations, the editor of a revision
// ---------------------------------------------------------------------------

/** True when the user's role holds `lore.steward`, or the user is an admin (the system owner or an admin-rule role). */
export async function isLoreSteward(userId: string): Promise<boolean> {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: {
      clerkUserId: true,
      role: {
        select: {
          name: true,
          level: true,
          rolePermissions: { select: { permission: { select: { name: true } } } },
        },
      },
    },
  });
  if (!user) return false;
  if (isSystemOwner(user.clerkUserId) || isAdminRole(user.role)) return true;
  return (
    user.role?.rolePermissions.some((rp) => rp.permission.name === STEWARD_PERMISSION) ?? false
  );
}

/** The nations a user owns: their own country plus the nations whose lore team they are on, default realm only. */
export async function ownedNationIds(userId: string): Promise<string[]> {
  const [user, authored] = await Promise.all([
    db.user.findUnique({ where: { id: userId }, select: { countryId: true } }),
    db.countryLoreAuthor.findMany({ where: { userId }, select: { countryId: true } }),
  ]);
  const candidates = [user?.countryId, ...authored.map((a) => a.countryId)].filter(
    (id): id is string => typeof id === "string"
  );
  if (candidates.length === 0) return [];
  const countries = await db.country.findMany({
    where: {
      id: { in: [...new Set(candidates)] },
      realmId: DEFAULT_REALM_ID,
      OR: [{ wikiSource: "ixwiki" }, { wikiSource: null }],
    },
    select: { id: true },
  });
  return countries.map((country) => country.id);
}

interface RevisionAuthor {
  authorId: string | null;
  author: string | null;
}

/** The user behind a revision: its `authorId`, else the approved ixwiki name claim of its author name, else null. */
async function editorUserId(revision: RevisionAuthor): Promise<string | null> {
  if (revision.authorId) return revision.authorId;
  const check = checkClaimName(revision.author ?? "");
  if (!check.ok) return null;
  const claim = await db.wikiNameClaim.findFirst({
    where: { source: "ixwiki", name: check.name, status: "APPROVED" },
    select: { userId: true },
  });
  return claim?.userId ?? null;
}

async function tierEditor(userId: string | null): Promise<TierEditor> {
  if (userId === null) return { userId: null, isSteward: false, ownedNations: [] };
  const [isSteward, ownedNations] = await Promise.all([
    isLoreSteward(userId),
    ownedNationIds(userId),
  ]);
  return { userId, isSteward, ownedNations };
}

// ---------------------------------------------------------------------------
// Reading a page's markers
// ---------------------------------------------------------------------------

/**
 * Template names as the marker list reads them: a leading `Template:` is dropped, then a redirect from a template
 * page (namespace 10) is followed one hop. Loaded once per evaluation (the grandfather backfill loads it once per run).
 */
export async function templateResolver(): Promise<(name: string) => string> {
  const rows = await db.wikiArticle.findMany({
    where: { source: "ixwiki", namespace: 10, redirectTargetSlug: { not: null } },
    select: { title: true, redirectTargetSlug: true },
  });
  const redirects = new Map<string, string>();
  for (const row of rows) {
    if (row.redirectTargetSlug === null) continue;
    redirects.set(
      bare(row.title).replace(/_/g, " ").toLowerCase(),
      bare(row.redirectTargetSlug).replace(/_/g, " ")
    );
  }
  return (name) => {
    const stripped = bare(name);
    return redirects.get(stripped.replace(/_/g, " ").trim().toLowerCase()) ?? stripped;
  };
}

function bare(name: string): string {
  return name.trim().replace(TEMPLATE_PREFIX, "").trim();
}

async function defaultRealmCountries(): Promise<
  Array<{ id: string; name: string; wikiPageTitle: string | null }>
> {
  return db.country.findMany({
    where: { realmId: DEFAULT_REALM_ID, OR: [{ wikiSource: "ixwiki" }, { wikiSource: null }] },
    select: { id: true, name: true, wikiPageTitle: true },
  });
}

// ---------------------------------------------------------------------------
// What a revision writes
// ---------------------------------------------------------------------------

interface RevisionContext {
  revisionId: string;
  editor: TierEditor;
  mwAuthor: string | null;
}

interface Plan {
  next: TierFields;
  events: PendingEvent[];
}

function clearBasePending(fields: TierFields): void {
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
function planRevision(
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

function eventRows(articleId: string, events: PendingEvent[], who: RevisionContext) {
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
function stateBefore(
  row: TierRow | null,
  parentDeclared: DeclaredTier | null,
  firstRevision: boolean
): TierState | null {
  if (row)
    return { baseTier: asBaseTier(row.baseTier), commonCoreRatified: row.commonCoreRatified };
  if (parentDeclared) return { baseTier: parentDeclared.base, commonCoreRatified: false };
  return firstRevision ? null : { baseTier: "canon", commonCoreRatified: false };
}

/** Everything a revision's evaluation reads without the page's record: no writes, no lock. */
interface RevisionInputs {
  who: RevisionContext;
  declared: DeclaredTier;
  /** What the previous revision declared; null for a first revision or one whose previous revision is missing. */
  parentDeclared: DeclaredTier | null;
  /** The page has no previous revision at all (`parentRevisionId` unset). */
  firstRevision: boolean;
  pageNations: string[];
}

interface CurrentRevision {
  id: string;
  wikitext: string;
  author: string | null;
  authorId: string | null;
  parentRevisionId: string | null;
}

async function loadInputs(title: string, current: CurrentRevision): Promise<RevisionInputs> {
  const parent = current.parentRevisionId
    ? await db.wikiRevision.findUnique({
        where: { id: current.parentRevisionId },
        select: { wikitext: true },
      })
    : null;
  const resolve = await templateResolver();
  // Ownership comes from the revision before the edit: adding your nation's category in the same edit gives no rights.
  const pageNations = nationsOf(parent?.wikitext ?? "", title, await defaultRealmCountries());
  const editor = await tierEditor(await editorUserId(current));
  return {
    who: { revisionId: current.id, editor, mwAuthor: current.author },
    declared: declaredTier(current.wikitext, resolve),
    parentDeclared: parent ? declaredTier(parent.wikitext, resolve) : null,
    firstRevision: current.parentRevisionId === null,
    pageNations,
  };
}

/**
 * What the previous revision declared, which the new revision is compared with: the row's remembered declaration; for
 * a row older than that column, the pending change (it is what the last declaring revision asked for), else the tier in
 * force; for a page with no record yet, its previous revision's base tier (the markers already in force before the
 * first-run scan) and no Common Core, which is what the grandfather backfill would put in the stewards' queue.
 */
function rememberedDeclaration(row: TierRow | null, before: TierState | null): Declaration {
  if (!row) return { base: before?.baseTier ?? "canon", commonCore: false };
  const fields = fieldsOf(row);
  const pendingCore = fields.pendingCommonCore;
  return {
    base: fields.lastDeclaredBase ?? fields.pendingBaseTier ?? fields.baseTier,
    commonCore:
      fields.lastDeclaredCommonCore ??
      (pendingCore === null ? fields.commonCoreRatified : pendingCore === "add"),
  };
}

/** What the revision does to the page's record as it stands now (`row` null: the page has no record yet). */
function planForRevision(inputs: RevisionInputs, row: TierRow | null): Plan {
  const { who, declared, parentDeclared, firstRevision, pageNations } = inputs;
  const before = stateBefore(row, parentDeclared, firstRevision);
  const remembered = rememberedDeclaration(row, before);
  const decision = decideTierChange({
    current: before,
    declared,
    remembered,
    editor: who.editor,
    pageNations,
  });
  const prev = row ? fieldsOf(row) : { ...NO_RECORD, baseTier: before?.baseTier ?? "canon" };
  const plan = planRevision(prev, decision, firstRevision && !row, who);
  plan.next.lastDeclaredBase = declared.base;
  plan.next.lastDeclaredCommonCore = declared.commonCore;
  // A page with no record yet whose tier did not change: its markers were already in force before this scan.
  if (!row && parentDeclared && plan.events.length === 0 && decision.base.status === "carried") {
    plan.events.push({ kind: "grandfathered", fromTier: null, toTier: plan.next.baseTier });
  }
  return plan;
}

/**
 * Locks the page's record for the transaction, creating it first when there is none (`ON CONFLICT DO NOTHING`, so two
 * first evaluations cannot collide). `row` is null when this call created it: the page had no record before.
 */
async function lockOrCreateRow(tx: Tx, articleId: string): Promise<TierRow | null> {
  const created = await tx.lorePageTier.createMany({
    data: [{ articleId, baseTier: "canon" }],
    skipDuplicates: true,
  });
  const row = await lockedRow(tx, articleId);
  return created.count > 0 ? null : row;
}

/**
 * Records the tier the page's newest revision declares: in force, or pending for its owners or the stewards
 * (rules in `decideTierChange`). A page not on ixwiki or not in the main namespace is skipped; a revision already read
 * (`lastRevisionId`) writes nothing, so a re-render, a template edit or a reader opening the page never changes a tier.
 * What the revision says is read first; the page's record is then locked, re-read and re-checked before the write, so
 * two processes evaluating one revision write one set of events and an owner's acceptance in between is never undone.
 */
export async function evaluateTier(articleId: string): Promise<EvaluateOutcome> {
  const article = await db.wikiArticle.findUnique({
    where: { id: articleId },
    select: { id: true, title: true, source: true, namespace: true },
  });
  if (!article || article.source !== "ixwiki" || article.namespace !== 0) return "skipped";

  const current = await db.wikiRevision.findFirst({
    where: { articleId, parked: false },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true, wikitext: true, author: true, authorId: true, parentRevisionId: true },
  });
  if (!current) return "skipped";
  const seen = await db.lorePageTier.findUnique({
    where: { articleId },
    select: { lastRevisionId: true },
  });
  if (seen?.lastRevisionId === current.id) return "unchanged";

  const inputs = await loadInputs(article.title, current);
  return db.$transaction(async (tx) => {
    const row = await lockOrCreateRow(tx, articleId);
    if (row?.lastRevisionId === current.id) return "unchanged";
    const plan = planForRevision(inputs, row);
    await tx.lorePageTier.update({
      where: { articleId },
      data: { ...plan.next, lastRevisionId: current.id },
    });
    if (plan.events.length > 0) {
      await tx.loreTierEvent.createMany({ data: eventRows(articleId, plan.events, inputs.who) });
    }
    return "recorded";
  });
}

// ---------------------------------------------------------------------------
// Owner and steward actions
// ---------------------------------------------------------------------------

const forbidden = (message: string) => new TRPCError({ code: "FORBIDDEN", message });
const nothingPending = () =>
  new TRPCError({ code: "NOT_FOUND", message: "This page has no pending tier change." });

type Tx = Prisma.TransactionClient;

/** The page's record, locked for the rest of the transaction so two owners accepting at once both count. */
async function lockedRow(tx: Tx, articleId: string): Promise<TierRow | null> {
  await tx.$queryRaw`SELECT 1 FROM "lore_page_tiers" WHERE "articleId" = ${articleId} FOR UPDATE`;
  return tx.lorePageTier.findUnique({ where: { articleId } });
}

async function writeAction(
  tx: Tx,
  articleId: string,
  next: TierFields,
  events: Array<PendingEvent & { actorUserId: string; revisionId?: string | null }>
): Promise<void> {
  await tx.lorePageTier.update({ where: { articleId }, data: next });
  await tx.loreTierEvent.createMany({
    data: events.map((event) => ({
      articleId,
      kind: event.kind,
      fromTier: event.fromTier,
      toTier: event.toTier,
      revisionId: event.revisionId ?? null,
      actorUserId: event.actorUserId,
      note: event.note?.slice(0, NOTE_LENGTH) ?? null,
    })),
  });
}

/** The row and the awaited nations the user owns; FORBIDDEN when they own none. */
async function ownerStanding(
  tx: Tx,
  articleId: string,
  userId: string
): Promise<{ row: TierRow; fields: TierFields; mine: string[] }> {
  const row = await lockedRow(tx, articleId);
  if (!row || row.pendingBaseTier === null) throw nothingPending();
  const owned = await ownedNationIds(userId);
  const mine = row.pendingAwaiting.filter((nation) => owned.includes(nation));
  if (mine.length === 0) throw forbidden("You do not own a nation this change is waiting on.");
  return { row, fields: fieldsOf(row), mine };
}

/** An owner of an awaited nation accepts the pending tier. The last acceptance puts the tier in force. */
export async function acceptPendingTier(articleId: string, userId: string): Promise<void> {
  await db.$transaction(async (tx) => {
    const { row, fields, mine } = await ownerStanding(tx, articleId, userId);
    const pending = fields.pendingBaseTier ?? fields.baseTier;
    const events: PendingEvent[] = [
      { kind: "accepted", fromTier: fields.baseTier, toTier: pending },
    ];
    const remaining = fields.pendingAwaiting.filter((nation) => !mine.includes(nation));
    if (remaining.length === 0) {
      events.push({ kind: "in_force", fromTier: fields.baseTier, toTier: pending });
      fields.baseTier = pending;
      clearBasePending(fields);
    } else {
      fields.pendingAwaiting = remaining;
    }
    await writeAction(
      tx,
      articleId,
      fields,
      events.map((event) => ({ ...event, actorUserId: userId, revisionId: row.pendingRevisionId }))
    );
  });
}

/** An owner of an awaited nation rejects the pending tier, which sends it to the stewards' queue. */
export async function rejectPendingTier(
  articleId: string,
  userId: string,
  note: string
): Promise<void> {
  await db.$transaction(async (tx) => {
    const { row, fields } = await ownerStanding(tx, articleId, userId);
    const pending = fields.pendingBaseTier ?? fields.baseTier;
    fields.pendingAwaiting = [];
    await writeAction(tx, articleId, fields, [
      {
        kind: "rejected",
        fromTier: fields.baseTier,
        toTier: pending,
        note,
        actorUserId: userId,
        revisionId: row.pendingRevisionId,
      },
    ]);
  });
}

/** A steward rules on everything pending on the page: a base tier change, and a Common Core add or removal. */
export async function stewardRule(
  articleId: string,
  userId: string,
  accept: boolean,
  note?: string
): Promise<void> {
  if (!(await isLoreSteward(userId))) throw forbidden("Only a lore steward can rule on this.");
  await db.$transaction(async (tx) => {
    const row = await lockedRow(tx, articleId);
    if (!row || (row.pendingBaseTier === null && row.pendingCommonCore === null)) {
      throw nothingPending();
    }
    const fields = fieldsOf(row);
    const events: PendingEvent[] = [];
    if (fields.pendingBaseTier !== null) {
      const requested = fields.pendingBaseTier;
      events.push({
        kind: "steward_ruled",
        fromTier: fields.baseTier,
        toTier: accept ? requested : fields.baseTier,
        note,
      });
      if (accept) fields.baseTier = requested;
      fields.pendingBaseTier = null;
    }
    if (fields.pendingCommonCore !== null) {
      events.push(...ruleCommonCore(fields, userId, accept, note));
    }
    fields.pendingAwaiting = [];
    fields.pendingRevisionId = null;
    fields.pendingById = null;
    fields.pendingMwAuthor = null;
    await writeAction(
      tx,
      articleId,
      fields,
      events.map((event) => ({ ...event, actorUserId: userId, revisionId: row.pendingRevisionId }))
    );
  });
}

/** Applies a steward's ruling on a pending Common Core change to `fields`; returns the event it makes. */
function ruleCommonCore(
  fields: TierFields,
  userId: string,
  accept: boolean,
  note: string | undefined
): PendingEvent[] {
  const adding = fields.pendingCommonCore === "add";
  fields.pendingCommonCore = null;
  if (!accept) {
    const kept = effectiveTier(fields);
    return [{ kind: "steward_ruled", fromTier: kept, toTier: kept, note }];
  }
  if (adding) {
    fields.commonCoreRatified = true;
    fields.ratifiedById = userId;
    fields.ratifiedAt = new Date();
    return [{ kind: "ratified", fromTier: fields.baseTier, toTier: "common_core", note }];
  }
  fields.commonCoreRatified = false;
  fields.ratifiedById = null;
  fields.ratifiedAt = null;
  return [{ kind: "removed", fromTier: "common_core", toTier: fields.baseTier, note }];
}

// ---------------------------------------------------------------------------
// One page's tier
// ---------------------------------------------------------------------------

export interface PageTier {
  tier: CanonTier;
  /** True when a tier change on the page is waiting on its owners or the stewards. */
  pending: boolean;
  /** The change the pending line describes, from `pendingChange`; both null when nothing is pending. */
  pendingFrom: CanonTier | null;
  pendingTo: CanonTier | null;
}

/** The tier in force on a page and whether a change is pending; a page with no record is canon. */
export async function pageTier(articleId: string): Promise<PageTier> {
  const row = await db.lorePageTier.findUnique({ where: { articleId } });
  if (!row) return { tier: "canon", pending: false, pendingFrom: null, pendingTo: null };
  const fields = fieldsOf(row);
  const change = pendingChange(fields);
  return {
    tier: effectiveTier(fields),
    pending: change !== null,
    pendingFrom: change?.from ?? null,
    pendingTo: change?.to ?? null,
  };
}

// ---------------------------------------------------------------------------
// The queue
// ---------------------------------------------------------------------------

/** The tier a pending row asks for: its base tier change, else Common Core being added, else what removal leaves. */
function requestedTier(fields: TierFields): CanonTier {
  if (fields.pendingBaseTier !== null) return fields.pendingBaseTier;
  return fields.pendingCommonCore === "add" ? "common_core" : fields.baseTier;
}

/**
 * The pending changes a user can act on: a steward sees every one and can rule on each (`viewerIsSteward`), even one
 * still waiting on nations; an owner sees the changes waiting on their nations.
 */
export async function listTierQueue(userId: string): Promise<TierQueueItem[]> {
  const [steward, owned] = await Promise.all([isLoreSteward(userId), ownedNationIds(userId)]);
  if (!steward && owned.length === 0) return [];
  const rows = await db.lorePageTier.findMany({
    where: { OR: [{ pendingBaseTier: { not: null } }, { pendingCommonCore: { not: null } }] },
    include: { article: { select: { title: true } } },
    orderBy: { updatedAt: "desc" },
  });
  const visible = rows.filter(
    (row) =>
      steward ||
      (row.pendingBaseTier !== null && row.pendingAwaiting.some((nation) => owned.includes(nation)))
  );
  const [names, nationNames] = await Promise.all([
    declarerNames(visible.flatMap((row) => (row.pendingById ? [row.pendingById] : []))),
    nationNamesById(visible.flatMap((row) => row.pendingAwaiting)),
  ]);
  return visible.map((row) => {
    const fields = fieldsOf(row);
    const change = pendingChange(fields);
    return {
      articleId: row.articleId,
      title: row.article.title,
      currentTier: effectiveTier(fields),
      requested: requestedTier(fields),
      awaitingNations: row.pendingAwaiting,
      awaitingNationNames: row.pendingAwaiting.map((id) => nationNames.get(id) ?? id),
      byName: row.pendingById ? (names.get(row.pendingById) ?? null) : row.pendingMwAuthor,
      revisionId: row.pendingRevisionId,
      viewerIsSteward: steward,
      pendingFrom: change?.from ?? null,
      pendingTo: change?.to ?? null,
      viewerOwnsAwaiting: row.pendingAwaiting.some((nation) => owned.includes(nation)),
    };
  });
}

/** The names of default-realm nations, one query for all of them. */
async function nationNamesById(nationIds: string[]): Promise<Map<string, string>> {
  if (nationIds.length === 0) return new Map();
  const countries = await db.country.findMany({
    where: { id: { in: [...new Set(nationIds)] }, realmId: DEFAULT_REALM_ID },
    select: { id: true, name: true },
  });
  return new Map(countries.map((country) => [country.id, country.name]));
}

async function declarerNames(userIds: string[]): Promise<Map<string, string>> {
  if (userIds.length === 0) return new Map();
  const users = await db.user.findMany({
    where: { id: { in: [...new Set(userIds)] } },
    select: { id: true, handle: true, forumUsername: true },
  });
  return new Map(
    users.flatMap((user) => {
      const name = user.handle ?? user.forumUsername;
      return name ? [[user.id, name] as const] : [];
    })
  );
}
