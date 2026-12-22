# Lore Canon Tiers, Link Graph and Why-Chains

**Status:** groundwork for AI-assisted lore (design: [`docs/superpowers/specs/2026-11-20-lore-groundwork-design.md`](../superpowers/specs/2026-11-20-lore-groundwork-design.md)). Nothing here calls a model: it is the non-AI foundation the later features read. The text the IxWiki community reads is [`lore-ai-rfc-draft.md`](lore-ai-rfc-draft.md). Where tiers sit in the wider lore flow: [`lore-lifecycle.md`](lore-lifecycle.md).

Scope is IxWiki only (`source = 'ixwiki'`), main namespace (0) for tiers and chains. Hubs and owners come from `Country` rows with `realmId = DEFAULT_REALM_ID` and `wikiSource` `'ixwiki'` or null.

## 1. How a tier is declared

The tiers, highest first: `common_core`, `canon`, `draft`, `future`, `non_canon`. A page declares its tier with markers **written in its own wikitext**: its own top-level template calls (resolved through template redirects) and its own `[[Category:...]]` links. A template nested in another template or a category a template adds does not count, so a page's tier changes only when that page gets a new revision and every change has an author. Editing `Template:NonCanon`, or a re-render after a renderer upgrade, never changes a tier.

| On the page | Declared tier |
|---|---|
| In `Category:Common Core` | Common Core (only once ratified, below) |
| `{{NonCanon}}` or `{{AbandonLore}}` | `non_canon` |
| `{{FutureLore}}` | `future` |
| `{{WIP}}`, or a nation variant such as `{{Urcea WIP}}` | `draft` |
| None of these | `canon` |

With several markers the lowest tier wins (WIP plus NonCanon is `non_canon`). Common Core is the exception: once a steward ratifies it the page is Common Core whatever else it carries, and a WIP banner on it means "still being expanded". The marker list is data in `src/lib/lore/canon-tiers.ts` (`TEMPLATE_MARKERS`, `WIP_SUFFIX`); a new variant is a one-line change. The effective tier is `effectiveTier(row)`: Common Core when ratified, else the base tier.

A tier is recorded when a page is rendered (`renderArticle` calls `evaluateTier` after every stored render), so classic edits (auto-sync then render) and WikiOS saves share one path. A revision already read (`lastRevisionId`) writes nothing.

A revision only *declares a change* when its base tier, or its Common Core flag, differs from what the previous revision declared (`lastDeclaredBase`, `lastDeclaredCommonCore` on `lore_page_tiers`; for a row older than those columns the pending tier, else the tier in force). The remembered declaration is updated by every revision whatever was decided. So a marker an owner rejected stays on the page without being declared again: the next edit, by anyone, neither puts it in force nor queues it a second time, and an owner's typo fix does not adopt a stranger's pending tag. A real change (the tag removed, or a different tag) is a new declaration. Several revisions that land before one render are read as one: the newest is compared with the last one read, and its editor is the one whose rights apply.

## 2. Who may change a tier

A page's nations are the default-realm countries whose name matches one of its categories, plus the country whose `wikiPageTitle` is the page. They are read from the revision **before** the edit, so adding your own nation's category in the same edit that changes the tier gives you no rights over it. The editor is the revision's MediaWiki author, mapped through an approved `wiki_name_claims` row to a user (a WikiOS save already knows the user). An owner holds the page's nation as `User.countryId` or through the nation's `country_lore_authors` team. A steward holds the `lore.steward` permission (admins count as stewards).

| Who made the edit | Result |
|---|---|
| A steward | The new tier takes effect. |
| The owner of the page's only nation | The new tier takes effect. |
| An owner of one nation on a page shared by several | Pending until an owner of every other nation on the page accepts, or a steward rules. A rejection sends it to the stewards. |
| Anyone else on a page with nations, or an editor who cannot be mapped to a user | Pending on every nation of the page: an owner of each accepts, or a steward rules, so the owners see it. The effective tier stays as it was meanwhile. |
| A page with no nation | Only a steward's change takes effect; anyone else's is pending for the stewards alone. |
| Common Core declared | Pending until a steward ratifies; until then the other markers decide. A steward removing it takes effect at once. |

The rules are pure and tested in `src/lib/lore/canon-tiers.ts` (`decideTierChange`); reads and writes are in `src/lib/wiki-os/services/canon-tier-service.ts`. Every change is an event in `lore_tier_events` (`declared`, `in_force`, `accepted`, `rejected`, `ratified`, `removed`, `grandfathered`, `steward_ruled`).

## 3. The queue

A pending change lives on the page's `lore_page_tiers` row (`pendingBaseTier`, `pendingAwaiting`, `pendingCommonCore`). A row waiting on nations (`pendingAwaiting` not empty) is in those owners' queue; a row waiting on no nation (nothing declared for it, or an owner rejected it) and every Common Core change wait on the stewards. A steward sees every pending row and can approve or decline it whoever it still waits on (`viewerIsSteward` on each queue row), so no row is stuck, including one that changes the base tier and adds Common Core in one edit (owners cannot rule on the Common Core part). WikiOS shows the queue under Governance, "Canon tier changes", in the page tools (`wikios.tierQueue`), and the editor margin shows a pending line for the page being edited, with Accept and Reject for an owner of an awaiting nation and Approve and Decline for a steward. A rejection edits no page: the declared marker simply stays not in force. Classic writers see the queue only in WikiOS.

## 4. Why-chains

The why-chain of a page is the shortest path along blue **prose** links, with redirects resolved, from a nation's main page (a hub) to the page. A link is prose when the page's own wikitext contains it (`wiki_links.isProse`); links a navbox or template adds still count for backlinks and red links but never for a chain or the orphan measure. Chains run through the main namespace only, pass through pages of any tier, and are capped at depth 6. Ties go to a hub of the page's own nations, then the shortest, then hub title alphabetically. A page with no chain says "Not yet connected to a nation's main page" and names its nations. The search is `src/lib/wiki-os/services/why-chain-service.ts`, shown on the reader's article header and the editor margin. `wikios.loreContext` is public but sits on the wiki read rate limit (`wikiReadProcedure`, 600 a minute like article reads), and the reader's calls go through `cachedWhyChain`: one search per page per minute, shared by concurrent calls, per process and never invalidated (a render or link edit shows within a minute; move it to Redis or invalidate on render if per-process staleness matters). The tier is read on every call, so an accept or reject shows at once.

## 5. Scripts

| Script | Purpose |
|---|---|
| `scripts/wiki-os/backfill-redirects.ts` | Imports classic IxWiki's redirects so chains and red links can step through them. |
| `scripts/wiki-os/backfill-render-links.ts` | Renders pages whose link rows are missing or have no prose link, filling `wiki_links` with `isProse` set. `[--all] [--limit N] [--dry-run] [--since ISO]`. |
| `scripts/wiki-os/backfill-canon-tiers.ts` | Grandfathers every main-namespace page with no tier record. `[--dry-run]`. |
| `scripts/audit/lore-health.ts` | Read-only health report. `[--json]`. |

### `backfill-render-links.ts`

Selects published ixwiki pages whose wikitext contains `[[` and that have **no prose link row**: either no `wiki_links` row at all, or only rows written before the prose flag existed (`isProse = false`). Without the second case, links stored by older renders would never gain the flag and why-chains would find nothing. `--all` takes every published page. Pages go one at a time through `renderArticle`, oldest `updatedAt` first, and a page rendered after the run's start is skipped. It prints progress every 100 pages and the run's start time; to resume an `--all` run after a stop, pass that time as `--since`. In production it needs the private render engine (`WIKIOS_MEDIAWIKI_INTERNAL_URL`); when `loopbackRendererMissing()` is true it prints why and exits 1, and never goes through the public wiki. `--dry-run` counts the pages and renders nothing. It also renders the redirect pages `backfill-redirects.ts` imported (they are published pages whose wikitext has `[[`; red links need their targets), which adds time, and because a redirect never gains a prose link, every default (non-`--all`) run selects pages with `[[` and no prose link again, redirects and plain link-free pages included; a repeat run is slower than the count of new work suggests. Rendering also evaluates each page's tier through `evaluateTier`, which compares the page's newest revision with its *previous* revision; the grandfather backfill reads the *newest* revision's markers as they stand. The two agree unless the newest revision changed a marker, so run the grandfather backfill first (runbook step 5).

### `backfill-canon-tiers.ts`

For every main-namespace ixwiki page with no tier record, writes `baseTier = declaredTier(...).base` in force from the newest live revision, sets `lastRevisionId` and the remembered declaration (`lastDeclaredBase`, `lastDeclaredCommonCore`) from that revision and records a `grandfathered` event. No banner changes meaning. A page that declares Common Core also gets `pendingCommonCore = "add"` (and a note on its event): it stays Canon and waits for a steward, which gives the stewards a ready queue. Idempotent; a page already recorded, including one the render path recorded meanwhile, is left alone. `--dry-run` prints the counts it would write. A page with no live revision has nothing to read and is reported as `no revision`.

### `lore-health.ts`

Read-only `$queryRaw`. Prints each metric with its count, or JSON with `--json`:

- link coverage: published non-redirect pages with `[[` that have at least one link row, as a percentage;
- orphans: published non-redirect main-namespace pages with no inbound **prose** link from another page (a link to a redirect counts for the redirect's target);
- hubs: the nations' main pages, how many have fewer than 5 inbound prose links and how many have none;
- effective tier counts, plus pages with no tier record yet;
- pending counts, split into owners (waiting on nations) and stewards;
- the 20 most-linked red titles, with the number of pages linking each (a title that is a page or a redirect is not red).

## 6. Owner's production runbook

Production is the owner's; each step is run by hand, in order. Steps 4 to 6 are safe to stop and run again.

1. **Migration SQL.** `scripts/deploy-production.sh` applies `prisma/migrations/20261120120000_lore_canon_tiers/migration.sql` before its push. It is additive and idempotent. It creates `lore_page_tiers` (with its `lastDeclaredBase` and `lastDeclaredCommonCore` columns; a database that has the table from an earlier run gets them by `ADD COLUMN IF NOT EXISTS`) and `lore_tier_events`, adds `wiki_links.isProse`, creates the `lore.steward` permission (it does not grant it), and builds the index `wiki_articles(source, redirectTargetSlug)` that why-chains use to find the redirects into a page. The index build takes a short write lock on `wiki_articles`; run it when nobody is saving.
2. **Grant `lore.steward`** to the steward role in `/admin` roles. Admins count as stewards without it.
3. **Deploy** the release that carries the canon tier, why-chain and queue code.
4. **`bun scripts/wiki-os/backfill-redirects.ts`** (`--dry-run` first). Brings classic's redirects in so the render step resolves them.
5. **`bun scripts/wiki-os/backfill-canon-tiers.ts --dry-run`**, check the counts against the table below, then run it without `--dry-run`. This is the first run: every page's newest revision is taken as in force (grandfathered, with no pending rows except Common Core), whatever the editor. Redirect pages imported in step 4 are recorded as Canon like any other main-namespace page, so the Canon total includes redirects, while the orphan and hub measures of `lore-health.ts` exclude them. A nation whose main page is missing does not appear in the hub metric.
6. **`bun scripts/wiki-os/backfill-render-links.ts`** (`--dry-run` first for the count). Needs the loopback renderer (`WIKIOS_MEDIAWIKI_INTERNAL_URL`). Expect hours: run it in tmux, one page at a time. If it stops, run it again; the default selection skips pages that already have a prose link. It renders the imported redirect pages too, and re-selects pages with `[[` and no prose link on every default run (see its section above). Pages are already recorded by step 5, so rendering writes no tier row and no pending change for them.
7. **`bun scripts/audit/lore-health.ts`** for the baseline; save the output next to the "before" numbers here. Then measure the why-chain p95 on the full mirror (local `ixstats`, after the backfills): time `whyChain` for a few hundred pages across hubs, spokes, deep pages and orphans and check the 95th percentile against the design's 150 ms ceiling before relying on it. Past the ceiling, the next step is the invalidating cache in the `ponytail:` comment on `cachedWhyChain`.

**Before the WikiOS cutover**, `renderStaleBatch` returns early (`!isWikiosV1Enabled() || loopbackRendererMissing()`), so a classic edit is evaluated for its tier only when a reader opens the page (which renders it) or a script renders it, not in the background. A classic edit made between the deploy and the first read is therefore compared with its previous revision at that later time, which is the same result as long as no further edit lands first; if several revisions land before one render, the newest is read as one change by its own editor.

## 7. Before numbers

Local development, 2026-11-28, before any backfill. The local `ixstats` database is the nearest thing to the mirror the audit measured (4,779 main-namespace pages); its links were never rendered, so coverage and orphans are the starting line, not a result. The small `ixstats_wv1` clone is what a worktree's `.env` points at.

`bun scripts/audit/lore-health.ts` on local `ixstats`:

```
Link coverage: 0.5% (46 of 10001 pages with links have link rows)
Orphans: 4779
Hubs: 132
Hubs with fewer than 5 inbound prose links: 132
Hubs with no inbound prose links: 132
Common Core: 0
Canon: 0
Draft: 0
Future: 0
Non-canon: 0
No tier record: 4779
Pending for owners: 0
Pending for stewards: 0
Most-linked red titles (pages linking):
      8  Conscription around the world
      8  Electoral system
      8  Fossil fuels in the World
      ...
```

`bun scripts/wiki-os/backfill-canon-tiers.ts --dry-run`:

| Database | canon | draft | future | non_canon | Common Core pending | no revision |
|---|---|---|---|---|---|---|
| local `ixstats` | 3491 | 1041 | 4 | 241 | 55 | 2 |
| local `ixstats_wv1` | 137 | 86 | 0 | 5 | 5 | 2 |

The audit's about 771 counts exact `{{WIP}}` pages only (767 on local `ixstats`). Nation WIP variants (`{{Urcea WIP}}` 255, `{{Caphiria WIP}}` 10, `{{Kir WIP}}` 4, about 270 in all) are Draft by design, so production's Draft count should be about 771 plus the variants (about 1,040 on this mirror), not 771. Common Core pending is 55 here against the audit's 58.

The render backfill was not run on local `ixstats` (see section 8 for the run on `ixstats_wv1`). `--dry-run` was checked on both databases, and with `NODE_ENV=production` and no private renderer it prints its message and exits 1.

## 8. After numbers (local `ixstats_wv1`)

Local development, 2026-11-28. In development `backfill-render-links.ts` does not need the private renderer (`loopbackRendererMissing()` is only true in production), so it ran for real against the local wiki parser. Order: `backfill-render-links.ts --limit 300` (252 pages selected: rendered 251, failed 1, "Zaclaria" timed out at 6000 ms), then `backfill-canon-tiers.ts` (a second run wrote nothing), then `lore-health.ts`.

| Measure | Before | After |
|---|---|---|
| Link coverage | not captured | 97.2% (243 of 250 pages with links) |
| Orphans | not captured | 54 |
| Hubs | not captured (22 in the wiki) | 22 |
| Hubs with fewer than 5 inbound prose links | not captured | 6 |
| Hubs with no inbound prose links | 20 | 0 |
| Canon / Draft / Future / Non-canon / Common Core | 2 / 2 / 0 / 0 / 0 | 139 / 88 / 0 / 5 / 0 |
| No tier record | 230 | 2 (pages with no live revision) |
| Pending for stewards | 0 | 5 (Common Core adds, waiting for ratification) |
| Prose links stored | 306 of 2,910 link rows | 12,279 of 19,703 link rows |

The "before" column is the head of the first report only; the coverage, orphan and hub-total lines of that report were not kept. The tier counts moved as the dry-run table above predicts: rendering recorded 225 pages through `evaluateTier`, so the grandfather run found only 5 (canon 4, draft 1) and the Common Core pending count (5) is the one the render path wrote. The `ixstats` figures in section 7 still stand as the mirror's starting line.

### `whyChain` timing on `ixstats_wv1`

After the render backfill (22 hubs, hundreds of prose links per large hub), median of 5 warm calls on this machine:

| Page | Kind | Median | Chain |
|---|---|---|---|
| Urcea | hub | 20.3 ms | hub |
| Welfare in Galata | spoke | 20.2 ms | Galata > Welfare in Galata |
| Union for National Solidarity (Urcea) | spoke | 19.0 ms | Urcea > page |
| Culture of Urcea | two hops | 26.5 ms | Urcea > Housing in Urcea > Culture of Urcea |
| E2E Story Chain Test | orphan | 21.1 ms | none |

The clone has about 250 pages, so these are a floor: each call's cost is mostly the fixed lookups (page, countries, hubs), and the backward search grows with the real corpus's 4,779 pages and its link density. The design's ceiling is 150 ms at p95; re-measure on the mirror after the production backfill.

### Smoke of the tier service on Postgres

The owner and steward actions were run against `ixstats_wv1` through the real SQL (`FOR UPDATE`, `ON CONFLICT DO NOTHING` via `createMany skipDuplicates`): `evaluateTier` (recorded, then unchanged), three concurrent first evaluations of one page (one recorded, two unchanged, no unique violation), an owner accept putting a tier in force, an owner reject sending it to the stewards, a steward ruling on a base tier change and on a Common Core add, and two concurrent accepts of one pending change (one succeeded, the other got "no pending tier change" after the lock). The rows and events the smoke made were deleted afterwards and the table counts matched.
