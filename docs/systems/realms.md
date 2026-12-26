# Realms — Places

**Last updated:** 2026-10-07
**Routes:** `/realms` (landing page and directory) · `/r/[realm]` (realm page: Overview) · `/thinkpages/r/[realm]` (live forum board) · `/r/[realm]/nations` ·
`/r/[realm]/manage` · `/r/[realm]/happenings` · `/admin/realms`
**Code:** `src/server/api/routers/realms/` (`index.ts`, `places.ts`, `region.ts`, `source-sync.ts`, `wiki.ts`, `map.ts`), `src/server/modules/realms/`
(`realms.region.ts`, `realms.region-actions.ts`, `realms.transfer.ts`, `realms.source-sync.ts`, `realms.source-apply.ts`, `realms.wiki.ts`, `realms.map.ts`, `realms.map-access.ts`), `src/lib/realms/sources/`, `src/lib/realms/realm-wiki-settings.ts`, `src/app/realms/`, `src/app/r/[realm]/(region)/`, `src/lib/realms/realm-region.ts`,
`src/server/api/routers/thinkpages/thinktanks/realm-board.ts`, `src/server/api/routers/thinkpages/realm-feed.ts`
**Product model and decisions:** [Realms framework spec](../architecture/realms-framework-spec.md) ·
region page design

A realm is a world that nations live in (`Country.realmId`; Ixnay is `id: "default"`, slug `ixnay`; `ixworld` and `default` resolve to it as legacy aliases via `isIxnaySlug`). The ownership,
claims, lore index and admin parts are described in the framework spec. This page covers realms as
**places**, the equivalent of a NationStates region: a directory to find them, a board where their nations
talk, a region page with its founder, officers, factbook, embassies and poll, and a feed that can be scoped to
one realm.

---

## 1. Realms landing page and directory (`/realms`)

`realms.directory` (public) lists the open realms:

- every realm with `visibility: "public"` and `status: "active"`;
- Ixnay (`DEFAULT_REALM_ID`), whatever its row says.

**Visibility and status rule (AT-6):**

| Realm                         | Listed (directory, its feed picker, embassy proposals) | Reachable by link (page, board, `?realm=`) |
| :---------------------------- | :----------------------------------------------------- | :----------------------------------------- |
| Public and active, or Ixnay   | Yes                                                    | Yes                                        |
| Unlisted and active           | No                                                     | Yes                                        |
| Archived                      | No                                                     | Yes, read-only and closed to claims        |
| Draft or generating           | No                                                     | Only its staff (founder, site admins)      |

- Listing is `DIRECTORY_REALM_WHERE` in `places.ts`. Nothing else lists realms to other players.
- The builder's realm picker also offers an active unlisted realm to the player who founded it or holds a nation
  there (their own realm, not a listing).
- Draft and generating realms are hidden by `isRealmHiddenFrom` / `isRealmPublished` (`realms.access.ts`): the realm
  page and header (`getBySlug`, `region.overview`, happenings, Manage), its board (`thinkpagesForum.getBoard`), the
  `?realm=<slug>` scope of the countries directory, leaderboards and maps (`resolveViewerRealmId`, which falls back
  to Ixnay as for an unknown slug), and other realms' embassy panels.
- Claims (filing, and approving a pending one) need an active realm or Ixnay (`isRealmOpen`).
- The realm feed (`thinkpages.getFeed({ realmId })`) takes a realm id, which only the pages above hand out.

Each row reports only counted facts:

| Field                   | Source                                                                                                                                                                                                                                                                            |
| :---------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `nationCount`           | Countries in the realm                                                                                                                                                                                                                                                            |
| `openNationCount`       | Countries in the realm with no owner (`ownerUserId: null`)                                                                                                                                                                                                                        |
| `myNationCount`         | Countries in the realm the signed-in viewer owns (0 when signed out)                                                                                                                                                                                                              |
| `maxNationsPerUser`     | The realm's nation cap (`Realm.settings`, default 1)                                                                                                                                                                                                                              |
| `board`                 | Always `{ recentPosts, lastPostAt }`: posts in the realm's forum section in the last `FORUM_ACTIVITY_WINDOW_DAYS` (7) days and its latest thread activity, both in real time (not IxTime). Public categories only, and the live board's category is left out (`notBoardCategory`) |
| `openNationPageCount`   | Nation pages of the realm's lore index that no country has taken yet (claimable, `realms.claimNationPage`; the same rule as the realm page's `nationPages`)                                                                                                                       |

Each row also carries `bannerUrl`, `tags` and `foundedAt` (`Realm.foundedAt`, else `createdAt`).

**Nation search.** `realms.searchNations({ query })` (public, `rateLimitedPublicProcedure`; query trimmed, 2 to 100
characters) finds nations whose name contains the query, case-insensitive, in the realms `DIRECTORY_REALM_WHERE`
lists only, so never in a draft, generating or unlisted realm. It returns at most `NATION_SEARCH_LIMIT` (20) rows,
sorted by name, each with its realm (`id`, `slug`, `name`) and `claimable`:

- `kind: "country"`: a non-demo country; claimable when nobody owns it. Owner ids are never returned.
- `kind: "page"`: a lore-index nation page no country has taken yet; always claimable.

### The landing page

`/realms` is an atlas of worlds (`src/app/realms/page.tsx`, sections in `src/app/realms/_components/`, the card in
`src/components/realms/RealmCard.tsx`). The page sits on the realms canvas with no boxed sections: a `PageHeader`,
then a main column and, from `lg`, a 20rem right rail. Below `lg` everything is one column in this order: search,
atlas, claims, Your realms, guide, feed.

**Header** (`RealmsHeader`): the title "Realms", a subtitle and one action. Newcomers (signed out, or signed in
without a nation) see "Worlds with their own nations, boards and lore. Claim a nation and play."; everyone sees the
counts line ("2 realms · 280 nations · 262 open", from `directoryTotals`). The action is **Sign in to play**
(signed out, back to `/realms`), **Join a realm** (no nation) or **Join another realm** (holds nations, outline);
the last two link to `#atlas`.

**Main column**

1. **Atlas grid** (`AtlasGrid`): every listed realm as one `RealmCard`, most open nations first (`atlasOrder`),
   then name. The search box in the rail filters it by name, description and tag. Sort and tag filters show only at
   `ATLAS_FILTER_MIN` (6) or more realms; only tags some realm uses are offered. Below `md` the grid is a
   horizontal scroll-snap row with cards at 84% width. Under the grid sits a **founding chip** (a small outline
   pill with one line beside it), hidden while a search or tag filter narrows the list: admins see **Found a
   realm** (to `/admin/maps/studio`), everyone else **Bring your realm** (to the ThinkPages Find a Realm board).
   With no realm the page says "No realms are open yet." above the chip.
2. **Your claims** (signed in, `MyClaims`): each claim's nation and realm, its status (pending review, approved,
   rejected) and a rejection's reason (`realms.myClaims`).

**Realm card.** A face band, the realm's crest overlapping its bottom-left, then the name as a stretched link (the
whole card opens `/r/{slug}`), an "N open" chip (only when N > 0), a two-line description, the tags and the meta
line ("{N} nations · {board activity}"). The way in links to `/r/{slug}/nations`: **Join** for a newcomer, **Claim
another** while the viewer holds fewer than the realm's cap, and at the cap no button, just "You hold N of M".
Both links carry an `aria-label` that names the realm. The face drifts against the pointer (at most 6px by 4px,
on `springSmooth`) and morphs into the realm page header's face through the shared `ViewTransition`
`realm-map-{slug}`; reduced motion turns both off.

**Map face** (`RealmMapFace`, `realms.mapFace({ realmSlug })`, `src/server/modules/realms/realms.map-face.ts`). The
face band uses the first of: the founder's banner, the realm's political map, the crest on the tint field (the
realm page header passes `showCrest={false}` because it overlays its own thumbnail). The map is only fetched when
the realm has no banner. It is built in PostGIS and drawn as inline SVG:

- **Projection and framing.** Web Mercator scaled so the world is 1000 units wide, clipped to latitude +/-75
  degrees (Mercator inflates the poles), framed on the nations alone (never on the land) into a 2.4:1 band with 4%
  padding. Simplification tolerances stay at or below 1.0 unit (1.5 segfaulted Postgres).
- **Layers.** Land is the realm's climate layer merged into one shape; nations are grouped by status: open
  (hatched in tint), claimed (solid tint) and other (NPC, locked, or a region with no country, drawn as land).
  Polar-cap climate rows are skipped. Colours are Facet tokens, so it follows light, dark and contrast settings.
- **Caching.** An in-process cache per realm for 1 hour (`CACHE_TTL_MS`); there is no invalidation on map edits and
  no Redis. The in-flight promise is cached, so concurrent callers share one build. A failed build is logged and
  remembered as "no face" for 5 minutes (`FAILURE_TTL_MS`); a failed land query is logged and the nations still
  draw over no land. A realm with no political layer has no face and falls back to the crest.
- **Access.** `mapFace` is a public, rate-limited procedure that resolves the slug strictly (`mutationRealmId`), so
  an unknown realm, or a draft the viewer can't see, is NOT_FOUND and nothing is queried.

**Rail**

1. **Search** (`RealmSearch`): one field. Typing filters the atlas; from two characters it lists nation matches
   below the field (`realms.searchNations`), each with its realm and a **Claimable** badge (to the realm's Nations
   tab) or **Claimed**.
2. **Your realms** (signed in, `YourRealms`): each realm where the viewer holds nations (`realms.myNations`) with
   its crest, name and "N of M"; each nation with **Play as** (`PlayAsNation`; the active one reads Active) and
   links to the realm's Board and Nations tab.
3. **Realm feed** (`RealmFeedPanel`): the ThinkPages feed for one realm, up to five compact rows (author,
   excerpt, time) linking to the post, then an "Open the feed" link to `/dashboard`. It defaults to the realm of the
   viewer's active nation (`useViewerRealmId`), or to **All realms** when signed out, and a selector switches
   between realms and All realms.

## 2. Realm feed filter

`thinkpages.getFeed` takes an optional `realmId`. Without it the feed covers all realms and is unchanged.
With it, the feed shows (`realmFeedWhere`):

- public posts by personas whose country is in the realm (`account.country.realmId`);
- plus, once the realm has a board, the board's posts (`visibility: "thinktank"` posts tagged
  `"group:<boardId>"`).

It composes with the `countryId`, `hashtag` and `filter` inputs and is cached per realm (the cache key includes the realm id).

Where it is used: the `/realms` feed panel (`RealmFeedPanel`). `/thinkpages/r/[realm]` has no feed tab: it is the
realm's forum board (§3). The `/dashboard` feed (`activities.getGlobalFeed`) is not realm-scoped yet.

## 3. Realm board (`/thinkpages/r/[realm]`)

`/thinkpages/r/[realm]` is the realm's landing page in the forum (`RealmLanding`): the realm's **live board**, with
the realm's forum categories (Hub, Character Threads, Current Events) beside it. The board is a forum board: its
messages are the posts of the realm's one board thread, read newest first through `thinkpagesForum.getBoard` and
pushed live to the realm's socket room. Code: `src/server/modules/thinkpages-forum/` (`board.ts`, `board-access.ts`,
`board-writes.ts`) and `src/server/api/routers/thinkpagesForum/board.ts`. The rest of the forum: [forum.md](./forum.md).

| Who                                                         | Can                                                                                                                |
| :---------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------- |
| Anyone who can see the realm (signed out included)          | Read the board                                                                                                     |
| Owners of a nation in the realm, and the realm's moderators | Post (as themselves or a persona), reply, edit their own message within 15 minutes, continue a message in a thread |
| Signed-in visitors (no nation in the realm)                 | Post on the board only, while the realm allows visitors                                                            |
| Site admins, the founder, officers with the `board` power   | Moderate the board and the realm's forum section, and set the board's visitor and slow-mode settings               |

Bans and archived realms bind on the board as in the rest of the realm's forum section (`realmPostingAccess`).

The `board` power means **Forum moderation**: hide, lock, warn and ban in the realm's forum section, from the
moderation console at `/thinkpages/mod` (the realm's Manage page links to it). Nobody can remove a nation from the
realm.

### The older ThinkTank board

Before the forum board, a realm's board was a ThinkTank of type `realm_board`, mapped by the `RealmBoard` model
(`prisma/schema/realm-boards.prisma`) and created the first time anyone called `realms.getBoard`, a procedure since
deleted. Boards created earlier stay ThinkTanks: their members still see them among their
groups at `/thinktanks`, the realm feed filter still includes their posts (§2), and live board mutes and bans were
migrated to realm-scope forum bans in forum phase 3 (the frozen `RealmBoardBan` rows still bind on the ThinkTank and
its chat). Its rules are in [ThinkTanks §4a](./thinktanks.md#4a-realm-boards-type-realm_board).

**Embassy posts:** a member can tick "Also show at our embassies". The post gets the pseudo-tag
`embassy:<realmId>`, and `getGroupFeed` on a partner realm's board includes it (labelled "From <realm>") while
the embassy is active: only `thinktank` posts that carry both the partner board's `group:` tag and its
`embassy:` tag (`groupFeedScope`). Moderators remove such posts on their own board only. Callers can't set
`group:` or `embassy:` tags themselves: `createGroupPost`, `createPost` and `updatePost` drop them
(`ownHashtags`), and editing a post's tags keeps the ones it has (`storedPseudoTags`).

## 4. Realm page (`/r/[realm]`)

The NationStates-style region page. Every tab shares a layout (`(region)/layout.tsx`): the banner, the name,
description and tags, a key-stats strip (nations, population, founded, founder, and the **in-world date** when
set) and the tab bar: **Overview**, **Board**, **Nations**, **Rules** (once the realm has rules; always for
`appearance` holders, with an empty state), **Map** (opens `/maps?realm=`) and, for the founder and officers,
**Manage**.
`realms.region.overview` serves the header and front page in one call; it hides draft and generating realms
from everyone but their staff, like `getBySlug` (§1, visibility rule).

**Hero** (`RealmHeroMap`, 200px tall on phones, 280px from `sm`). A founder's banner fills it. Without one it is
the realm's live map: the SVG map face paints at once (and is the shared element the atlas card morphs into),
then, once the browser is idle, `realms.mapGeo({ realmSlug })` loads and a MapLibre map crossfades over it,
framed like the face (`coverView` in `src/lib/realms/hero-map.ts`). Drag pans; the +/- buttons, Ctrl/Cmd +
scroll, or two fingers on touch zoom (`cooperativeGestures`, so the page still scrolls); zoom stops at 5.
Colours are Facet tokens resolved to `rgba()` (claimed solid tint, open hatched, land and unclaimable regions
neutral) and repaint on a theme change. Hovering a nation shows a card (flag, name, "Claimed by a player",
"Open to claim" or "Not open to players"); clicking an open nation opens the Nations tab filtered to it
(`?nation=`), any other country its page. Names appear from 1.5 zoom levels in. "Open full map" goes to
`/maps?realm=`. `mapGeo` is the face module's GeoJSON twin: each nation as lon/lat GeoJSON (0.1 degree
simplification, +/-75 degree clip) with its id, name, slug, flag and status, plus the realm's land and the nations'
bounds, under the same 1 hour cache, failure memory, land fallback and strict access as `mapFace`.

**Overview:** the factbook (or the description), "Read the lore" to the realm's `Portal:` page, the latest five
board posts, and claimable nations. The sidebar (stacked under the main column below 1024px) has:

- **Community:** the realm's links (forum, Discord, wiki, map, website, other; `Realm.communityLinks`, at most 8,
  `https://` only), each with its kind's icon, opened in a new tab with `rel="noopener noreferrer nofollow"`.
  Hidden when there are none;
- **Officers:** the founder, or "Administered by IxStats staff" when `Realm.ownerId` is `"system"`, and each
  officer's title and nation;
- **World Census:** the realm's top five nations in one of ten categories (`achievements.getCountryLeaderboard`
  with `realm`), linking to `/leaderboards?realm=`;
- **Realm poll:** the one open poll (`Poll.realmId`); owners of a nation in the realm vote (`polls.vote` checks);
- **Embassies:** realms with an active embassy;
- **Happenings** (`realms.region.happenings`): new nations, approved claims, embassies opened, officers
  appointed and the realm's nations' public game events (`ActivityFeed`), newest first. Composed on read. The
  panel shows the latest 15 and links to **See all** (`/r/[realm]/happenings`): the whole history, filtered by
  kind (`kinds`) and loaded a page at a time (`cursor` is the previous page's `nextCursor`, the oldest time it
  showed; each source reads one more than the page to know whether more remain).

**Nations:** every nation, the viewer's first, with **Play as** and **Leave realm** on their own, then the viewer's
claims in this realm (`realms.myClaims({ realmSlug })`) and the claimable nations. A claimable nation the viewer
claimed shows **Pending review**, or the rejection's reason with **Claim again**.

**Rules (`/r/[realm]/rules`):** the founder's rules (`Realm.rulesWikitext`, rendered and sanitized into `rulesHtml`
on save like the factbook). While a realm has rules, the claim list shows their opening lines, **Read the rules**
and an **I have read the realm's rules** checkbox, and Claim stays disabled until it is ticked. The server enforces
it: `realms.claimNationPage` and `realms.claimCountry` take `acceptedRules` and refuse with `PRECONDITION_FAILED`
(`RULES_NOT_ACCEPTED`) when the realm has rules and it is missing; the filed claim records `rulesAcceptedAt`.
(`/setup` claims Ixnay nations and shows that error if Ixnay ever gets rules.)

**Realm clock and in-world date:** every realm has its own clock (`Realm.settings.clock`; math in
`src/lib/realms/realm-clock.ts`, actions in `src/server/modules/realms/realms.clock.ts`, server reads in
`src/server/shared/realm-time.ts`; designs: 2026-10-14-realm-clocks-design.md
(phase 1) and [2026-10-25-realm-time-design.md](../specs/2026-10-25-realm-time-design.md), which wins where they differ).
A realm is founded with one (start date, era, speed; `realms.create-from-world.ts`), and older realms got one at the
realm time migration, continuous with IxTime. Ixnay's clock is the bot-synced IxTime. In Manage → Time the founder (or
site staff) changes the speed (0 pauses, up to ×12, at most once a week; staff exempt), the era and the calendar
(custom month names and lengths, Gregorian by default), and jumps the date forward (at most 5 in-world years, once a
week; time really passes). The stats strip shows the realm's date and speed. The simulation runs on it (phase 2,
shipped): a nation's economy, budget year, issues, policies, elections, intents, diplomacy timers (cultural exchanges,
embassy status and severance) and defense timers (operations, conflict windows, strikes) read its realm's clock through
`clockForCountry`, and a paused realm's operations wait. Platform-wide systems (Vault, cards, achievements, forum and
ThinkPages timestamps, sports) run on real time.

**Claimed nation pages prefill their nation (AT-3):** approving a claim on a nation page (by a moderator, or at
once for the page's verified creator) first reads the page's infobox (`fetchNationPagePrefill` in
`realms.prefill.ts`, the builder's wiki import parser `parseInfoboxWithTemplates`), then creates the Country with
its population, GDP per capita, area, continent, government, flag and coat of arms instead of the placeholder
baseline, and a NationalIdentity (official name, capital, largest city, motto, currency, languages, demonym,
anthem, religion). MyCountry and the builder's editor open on those values. Implausible figures are dropped; an
unreachable page (8 second limit) or a page without an infobox gives the plain baseline. The builder refuses to
found a nation named after one of the realm's nation pages (`countries.createCountry`): those are claimed.

**Claim notices (AT-5):** a rejected claim notifies its claimant (`notifyClaimRejected` in `realms.notices.ts`,
event `realmsNotification`): a moderator's rejection with its reason, an automatic one when another player took the
nation first, and rival pending claims turned away by an approval. It goes through `notificationAPI.create`, so the
recipient's preferences apply (`recipientAccepts`: the system category and minimum urgency). Approvals notify
through `onNationAssigned` ("Country Assigned"). Leaving
(`realms.region.abandonNation`) needs the nation's name typed; the nation is released (unclaimed), a frozen board
restriction on it stays (it keeps binding the player, never the next claimant), and the player loses an officer post if it was their last nation there.

### Governance

| Who                                        | Powers                                                                                                                                                                                         |
| :----------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Founder (`Realm.ownerId`), and site admins | Everything below, plus appointing officers; the founder alone hands the realm over from Manage                                                                                                 |
| Officer (`RealmOfficer`, custom title)     | The powers the founder grants: `appearance` (factbook, header, rules, links, in-world date), `board` (Forum moderation: hide, lock, warn and ban in the realm's forum section), `diplomacy` (embassies and the poll), `claims` (review the realm's claims), `map` (edit the realm's map, borders and labels, and import maps; see below) |

`realmPowers` / `hasRealmPower` (`realms.access.ts`) decide; `requireRealmStaff` (`realms.region.ts`) gates every
Manage action and makes an archived realm read-only. Officers must own a nation in the realm (at most 12).

**Map editors:** `canEditRealmMap` / `canImportRealmMap` (`realms.access.ts`) allow site admins, the founder and
officers holding `map`, in their own realm only; Ixnay's map stays with site admins, and an archived realm's map is
read-only (`realmMapAccess`, `realms.map-access.ts`). The world editor's procedures (border edit, split and merge,
region links, linkage validation and name matching, realm labels) resolve the edited realm through `editableMapRealmId`
(`src/server/api/trpc/realm-scope.ts`) and refuse any other realm with `FORBIDDEN`. Founders and map officers open the
world editor from **World editor** on `/maps?realm=<slug>`. A map officer renames a region, not the nation linked to
it. They also create a nation from an unlinked shape in their realm (each one recorded in `AdminAuditLog` for site
admins) and edit the map features of its unclaimed nations. See [maps.md](maps.md#realm-maps).

**Claims reviewers:** `realms.reviewClaim` accepts site admins, the founder, and officers holding `claims` in the
claim's realm (only the reviewer's own `RealmOfficer` row is read); `realms.listClaims` lists the realms the caller
founds or reviews for. An officer can't approve their own claim (they may still reject it); the founder and site
admins can.

**Handing a realm over** (`realms.transfer.ts`): site admins transfer any realm in `/admin/realms` (the Transfer
action, `realms.region.adminTransferOwner`) to an active account picked from the user list (by nation or Clerk id),
or back to IxStats staff; Ixnay stays with staff. The founder hands their own realm to a player who owns a nation
in it or is one of its officers (Manage → **Hand over**, `realms.region.handOver`, candidates from
`handOverCandidates`). Both need the realm's slug typed (checked on the server), write an `AdminAuditLog` row
(`REALM_OWNER_TRANSFERRED`, `changes` holding `previousOwnerId`, `newOwnerId`, `keptPreviousAsOfficer` and `via`),
drop the new founder's officer post, and notify the new founder (and a previous founder staff replaced). The
previous founder loses the founder's powers unless **Keep previous owner as officer** is ticked: they stay on as a
"Former founder" officer holding every power. Until a realm is handed to a player it is administered by staff.

**Deleting a realm (AT-8):** site admins delete a realm created by mistake from `/admin/realms`
(`realms.region.deleteRealm`, `realms.admin.ts`), confirmed by typing its slug. It refuses Ixnay, and any realm
that still has nations or map regions: deleting never releases, moves or deletes a nation, so such a realm is
archived instead (status Archived: read-only, closed to claims). An empty realm's claims, lore index, officers,
embassies, frozen board restrictions, polls and forum categories go with it, and its board group is deactivated.

### Manage tab (`/r/[realm]/manage`)

Sections follow the caller's powers: **Appearance** (banner and thumbnail, each uploaded or given as an `https://`
address; description; up to five tags from `REALM_TAGS`), **Links** (community links), **Time** (the realm clock; founder and site staff),
**Factbook** (the WikiOS canvas editor; saved as wikitext plus rendered, sanitized HTML), **Rules**
(the same editor; empty text removes the rules), **Officers** (each power with a one-line description), **Claims**
(the founder and officers holding `claims`; the admin claims list narrowed to the realm, with Approve disabled on an
officer's own claim),
**Embassies** (propose to a directory realm; the other realm accepts or declines; either side closes; a
proposal crossing one from the other realm opens the embassy at once), **Poll** (one open at a time, 2 to 10
options, optional end date), **Forum moderation** (holders of `board`: a link to the moderation console at `/thinkpages/mod`, narrowed to the realm), **Map** (holders of `map`: planet radius, base image, credit
line, clearing the default view, and **Recompute areas**, whose "Also set nations' land area from the map" box only
the founder sees; see [maps.md](maps.md#realm-maps)), **Map import** (holders of `map`, not in an archived realm:
the realm map import wizard fixed to the realm, with its applied imports and Roll back; see
[maps.md](maps.md#realm-map-import-engine)), **Source sync** (founder only; see below), **Wiki** (founder only; see
below; the chosen map's **Import this map** starts the map import) and **Hand over** (the founder only, `manage.canHandOver`).

**Banner and thumbnail uploads:** the Appearance fields upload through the site's image upload route
(`/api/upload/image` via `uploadImageFile`: signed in, rate limited, PNG/JPG/GIF/WEBP/SVG only, 5MB, SVG
sanitized), the same path flags and coats of arms use, and keep the address field as an alternative.
`updateAppearance` accepts only an `https://` address or a file that route produced (`/images/uploads/uploaded_…`,
`isRealmImageUrl`); pages render either through `assetUrl`.

### Source sync

A realm's nations, figures, borders and alliances can follow an outside source (`RealmSourceSync`, one per realm):
a public GitHub repository read through a source adapter (`src/lib/realms/sources/adapters`; today the
`eurth-map` layout: a JavaScript nation table, an organisation list and GeoJSON borders, read with a literal-only
reader, never evaluated). Every value (repository, ref, file paths, field names, wiki link prefixes, alliance type
rules, attribution, options, a free-text continent table) is the realm's own; presets
(`src/lib/realms/sources/presets`) only fill them. Site admins (`/admin/realms` → Source sync) and the founder
(Manage → Source sync) configure it, dry-run it (the diff, with per-entry decisions: match by hand, exclude, pin a
field, alliance type), apply it and see the run history (`RealmSyncRun`); the `realm-source-sync` cron job runs
realms whose schedule is due. New nations are created **unclaimed** (`ownerUserId` empty, shown as **Unclaimed**
with **Claim** on the realm's Nations tab, the map panel and the country page); a claim hands the existing nation
over. A sync never deletes a nation, never removes an alliance member and never changes a claimed nation's owner.
Borders go through `src/lib/maps/realm-map-writer.ts`. Runbook: [realms-eurth-onboarding.md](../operations/realms-eurth-onboarding.md) step 4.

Alliances are realm-scoped (`Alliance.realmId`): names are unique per realm, and only nations of the alliance's
realm can be invited to or join it.

### Realm wiki and world discovery

A realm names the sister wiki its lore lives on and how its world is found there: `Realm.settings.wiki` (wiki id,
root category, keyword, roster category, portal page, extra map categories; validated and normalized by
`realmWikiSettingsSchema` in `src/lib/realms/realm-wiki-settings.ts`; other keys of `Realm.settings` are kept). Only a
wiki listed in `src/lib/wiki-os/wiki-hosts.ts` (with `reader: true`) can be named, by id, never by URL. Site admins
(`/admin/realms` → **Wiki**) and the founder (Manage → **Wiki**) edit it (`canModerateRealm`, like the source sync); the
`eurth-map` source preset carries Eurth's values and fills them when the realm has none. `import-realm-lore.ts` takes
its defaults from it.

`realms.wiki` (`routers/realms/wiki.ts`, logic in `realms.wiki.ts`):

| Procedure | What it does |
| :-- | :-- |
| `get` | The settings, the chosen wiki map, the wikis and presets offered |
| `save` | Save or clear the settings |
| `discover` | One discovery step: `roster`, `hints` (up to 50 titles) or `maps`; a refused step returns what it read with `blocked` |
| `chooseMap` | Fetch and check the file's original (allowlisted wiki hosts, 40 MB, SHA-1, 64 MP header check), store `settings.map` |
| `recheckMap` | Compare the wiki's current SHA-1 with the stored one: `unchanged`, `changed` or `missing` (records `checkedAt`) |
| `infoboxHints` | Per roster nation: capital coordinates and a proxied locator map thumbnail (complete answers cached an hour) |

Discovery (`src/lib/realms/sources/iiwiki-discovery.ts`) is a standalone service, not a source-sync adapter: adapters
parse files a GitHub provider fetched, synchronously and offline, and the sync already takes roster nations and their
infobox figures from the lore index. Its reader (`wiki-discovery-client.ts`) is sequential, paced (400 ms), capped
(60 requests a step), honours Retry-After (up to 20 s, twice) and stops on a 403 or a challenge page without marking the
host offline for the app. The chosen map (`settings.map.source = { wiki, fileTitle, sha1 }`, `attribution`, `file`) is
what the map import will start from: `fetchChosenWikiMapOriginal(db, realmId)` returns its original bytes, type,
dimensions and file name, checked the same way, and refuses (`CONFLICT`) a file whose SHA-1 changed since it was chosen. Runbook: [realms-eurth-onboarding.md](../operations/realms-eurth-onboarding.md) §3.0 and §6.0.

## 5. Known gaps

- Existing board ThinkTanks no longer sync their members with nation ownership: their member rows and chat
  participants stay as the board's last open left them.
- The `/dashboard` feed and trending are not realm-scoped. The realm feed is shown only on `/realms` and the board.

- A tRPC query that names a nation (`countryId` or `countryIds`) of an unpublished realm is NOT_FOUND for everyone but
  the realm's staff, a map-draft preview link and the nation's owner (`readableCountryMiddleware`,
  `src/server/api/trpc/middleware.ts`). Reads by another record's id (a route, an election, a directive) do not check it.

## 6. Map and transport isolation

- Transport routes and hubs take their owning country's `realmId` when created (AT-1). Rows created before this
  were all saved to Ixnay; the one-off `db:backfill-transport-realm` moves them to their country's realm (idempotent;
  rows with no owning country stay where they are). It was retired on 2026-10-21: if a database has not run it,
  restore `scripts/realms/backfill-transport-realm.ts` and `transport-realm-plan.ts` from git
  (`git log --diff-filter=D --oneline -- scripts/realms/backfill-transport-realm.ts` names the commit;
  `git checkout <commit>^ -- <path>`), then run `bun scripts/realms/backfill-transport-realm.ts` and again with `--apply`.
- The flag lookup by country name (`countries.flags.resolveBatch`) is scoped to the viewer's realm, or `?realm=` (AT-18).
- Ixnay's ocean labels and guided tour show only on Ixnay's map (AT-2).
- Map wiki lookups (`geoWiki.*`) use the wiki the realm's lore index was imported from (its `RealmPage.wikiSource`),
  and link to the in-site reader. Ixnay, and a realm with no lore index, keep ixwiki then iiwiki (AT-12).
- A coordinates embed in a wiki article shows Ixnay's map in an IxWiki article; in another wiki's article, the map
  of the realm whose lore index holds the article, else of the only realm whose lore comes from that wiki
  (`realms.map.realmForWikiArticle`); otherwise the viewer's realm.
