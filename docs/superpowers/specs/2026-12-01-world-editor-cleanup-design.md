# World editor cleanup: one shell for realm admins

Status: design, approved section by section by the owner on 2026-12-01 (question rounds in the session). Approach A.

## Intent

The map editor (`src/components/maps/editor/`) carries two generations of UI that are both live. Which one a realm admin
sees depends on what they clicked: the border mode swaps the tool rail, options bar and right panel for different
components; placing a feature uses the old property forms while editing it uses the newer inspector; the nation panel
leads with developer data (feature ID, centroid, raw JSON). The editor should instead let a realm admin (founder, or an
officer with the Map power) make small edits and large ones intuitively, in one consistent Facet workspace built from the
standard `~/components/ui` primitives.

## Goals

- One editor shell, one tool rail, one inspector, one options bar, for every edit a realm admin makes.
- Small edits are quick and safe; large edits are previewed and revertible.
- Proper Facet: `input` content type, Workspace variant (tools over a Visualization). The map is the Canvas; the bars and
  panels over it are Chrome (`FacetMaterial layer="chrome"` + `facet-chrome-subtle`); sections inside panels are Wells /
  `FacetList` rows; overlays use `Sheet`, `Dialog`, `AlertDialog`, `Popover`, `DropdownMenu`, `ContextMenu`, `Tooltip`.
  Choice controls per the Facet table (`SegmentedControl`, `ToggleGroup`, `Switch`, `RadioCardGroup`). Copy per Facet §9.
- The player's country editor (`/mycountry/map-editor`) moves to the same shell in the same pass.

## Non-goals

- New world-generation algorithms, terrain, tiles or rendering changes.
- The site-admin World Studio (`/admin/maps/studio`) is untouched apart from links.
- Full shape editing on phones.

## Anti-goals (a failure even if it works)

- Two editors or two looks living side by side again, even temporarily on `rose-garden`.
- A dockable/configurable panel system creeping back.
- Realm admins seeing raw ids, JSON or database records by default.
- Any edit that silently changes a neighbour, a region or player data without it being shown first.

## Constraints

- Facet spec `docs/reference/facet-design-system.md` and its ratchet tests (`facet-ratchet`, `use-state-ratchet`,
  `check:compiler`). No `@radix-ui/*` imports in feature code; icons from `iconoir-react`.
- Complexity thresholds from `CLAUDE.md` (cyclomatic/cognitive < 22, no `any`/`unknown`).
- More than ~5 `useState` in a file → reducer in `src/lib/` (CLAUDE.md "State modeling").
- Database: additive schema only (new model for the change log); production write commands are blocked.
- Import direction: routers thin, logic in `src/server/modules/maps/`.
- No builds in this repo; gates are `typecheck:*`, Jest, lint.

## Approaches considered

- **A. Rebuild the shell in place, phased, deleting as we go (picked).** Each phase leaves a working editor and removes
  what it replaces. Big diff, but no period with two editors.
- B. Reskin only. Keeps the border mode and docking; contradicts "no mode switch" and "fixed layout".
- C. New editor beside the old, then switch. Safest for users, but recreates the very duplication being removed.

## The design (owner decisions)

### 1. Entry and shell

- **One address:** `/maps?realm=<slug>&edit`. The editor opens in place over the live map (keeps the view and the warm
  map instance). `/admin/maps/editor` redirects there (site admins: `?realm=` optional, as today). Manage's Map section
  gets one "Edit the map" button and one "Generate world" button; the two current text links go.
- **Layout: fixed, docked edge panels.** Left to right: tool rail · outline panel · map · inspector panel. Panels are
  full-height subtle chrome flush to the edges with hairlines. No docking, tab dragging, panel placement, split ratios or
  "Lock panels"; the saved-layout localStorage keys are dropped. Panel widths may be resizable (builder's call) but not
  movable.
- **Top bar (minimal):** left: Done, realm name, undo/redo (always shown). Right: save status (Saving… / Saved / error),
  a search field (jump to any nation, region, place or label on the realm map), one ⋯ `DropdownMenu`: Import…, Export
  GeoJSON, Save current view as default, Keyboard shortcuts, and a site-admin group (Generate transport, Recalculate geo
  profile, Simplify all regions). Grid, snap, rivers and relief toggles leave the top bar.
- **Onboarding: empty states teach.** No welcome modal. With nothing selected the inspector shows an `EmptyState`-style
  prompt ("Select a nation or region, or pick a tool on the left") and the common jobs as buttons (Draw a region, Add a
  city, Fix what needs attention). Each active tool shows a one-line hint. The help button and `MapEditorWelcomeModal`
  go.

### 2. Save model: live small, preview large

| Edit | Behaviour |
|------|-----------|
| Inspector field edits (name, type, population, wiki…) | Save on Enter or blur, quietly. Top-bar status shows it; Ctrl+Z undoes; errors inline under the field. No Save buttons, no toasts for routine saves. |
| Placing a city, place, peak or label | **Form first, then Add** (owner override): click marks the spot, the inspector shows the form (with terrain suggestions: coast, elevation, detected region), nothing is saved until Add. |
| Shape changes (nations, regions) | Collected in a draft; the floating bar shows the change count with Discard / Save. |
| Bulk operations (imports, combine regions, multi-delete, generated regions, world apply) | Always a before/after preview, applied as one undoable step, listed in History with Revert. |

### 3. Outline panel (left)

- **Drill-down by nation.** Top level: search/filter, Needs attention (count), Nations (claimed and unclaimed shapes),
  Labels, Layers. Selecting a nation (in the list or on the map) drills in: a back row ("All nations"), then that
  nation's Regions, Cities, Places, Water, Routes. Filter works at both levels. Rows are `FacetList` rows (36px, 44px
  coarse).
- **Needs attention** (top-level group, each item selects and zooms to its subject):
  - pending player edit requests for this realm (approve/reject in the inspector, with before/after on the map);
  - linking problems: shapes without a nation, nations without a shape, name mismatches (today's Links tab);
  - geometry problems: overlaps, sliver gaps, regions outside their nation, nation ground not covered by any region;
  - cities outside any region of their nation;
  - nations and regions without a wiki article.
- **Layers section:** per layer show/hide, lock (can't select or edit) and opacity. Layers: borders, regions, cities,
  places, labels, routes, water, climate, relief (relief only where the realm has it).
- **Labels** (oceans, seas, continents) become ordinary features: listed at top level, selectable and draggable on the
  map, edited in the inspector, added with the Place tool's Label variant. `RealmLabelsDialog` and `RealmMapMenu` go.

### 4. Tool rail (left edge)

Six task slots, one shortcut set with no clashes (current clashes: P, M, T):

| Slot | Variants (chosen in the options bar) | Notes |
|------|--------------------------------------|-------|
| Select | Click, Lasso | Shift-click adds to selection |
| Shape | Reshape, Split, Merge, Brush territory, Trace river/coast | Enabled when a nation or region is selected; replaces the separate border mode |
| Draw region | — | New region carves its ground out of overlapped regions, clipped to the nation outline, previewed before save |
| Place | City, Place, Peak, Label | Form first, then Add |
| Water & routes | River, Lake, Route | |
| Measure | Ruler | |

Slots remember the last variant used. Tooltips show name and shortcut (`Tooltip` with `shortcut`).

### 5. Tool options and draft bar (floating, bottom of the map)

One chrome bar, shown only when the active tool has settings or a shape draft exists. Left: the tool's variants
(`SegmentedControl`) and settings (brush size `Slider`, snap `Switch` + tolerance, "Move shared edges" `Switch`, grid
`Switch`). Right: draft summary ("Caphiria + Urcea · 2 shapes changed"), Discard, Save. On Save with issues the bar lists
them ("1 overlap with Urcea · 2 slivers"), each clickable to zoom, with "Fix automatically" where possible; Save still
works and unresolved issues go to Needs attention.

### 6. Shape editing rules

- **Neighbours follow by default:** shared edges move together; the neighbour's change joins the same draft and is
  listed before Save. "Move shared edges" off allows carving into a neighbour on purpose.
- **Regions follow the outline:** when a nation's outline changes, its regions are clipped to it and gained ground goes
  to the nearest region; the draft preview says so ("3 regions resized").
- Validation on Save: show issues, offer fixes, allow save (above).
- Existing draft autosave/restore (`MapEditorSession`) is kept.

### 7. Inspector panel (right)

- **One inspector component family** (the newer `inspector/FeatureInspector` line) handles every feature type, both
  while placing (form + Add) and once it exists. `FeaturePropertyPanel`, the `properties/*Form` set, `SmartPlacement`'s
  separate panel and `BorderEditorPanel` are folded in or deleted.
- **Nation:** one scroll, actions on top. Header: flag, name, claimed/unclaimed `Badge`, area. Actions row: Edit shape,
  Regions, ⋯ (the same items fragment as the map `ContextMenu`). Collapsible sections: Identity (name, Nation field, wiki
  article) · Regions (count, Generate regions, Import regions) · Sovereignty (today's Sovereign tab) · Slot settings
  (claimable, delete slot) · Technical details (feature id, centroid, fill, database record, properties JSON; **site
  admins only**, collapsed).
- **Linking: one searchable Nation field** (`autocomplete`/`command` primitive): pick a nation to link, "None" to
  unlink, last row "Create nation “<typed>” from this shape". Empty + warning badge when unlinked.
- **Multi-selection:** count, list of selected items, **Combine regions** (union, subtract, intersect) and **Delete all**
  (one `AlertDialog` naming the count, undoable). The floating set-a-field batch bar (`BatchActionsBar`) is removed.
- **Player edit request:** before/after on the map, requester, note, Approve / Reject.

### 8. Import (one flow)

⋯ → Import… opens one `Sheet` flow (Facet `input` Flow variant): ① what: the realm's borders, or one nation's regions ·
② upload: image, SVG or GeoJSON · ③ match names (review unmatched) · ④ preview on the map with issue counts · Apply.
Every applied import is revertible from History. It reuses the existing pipelines: realm borders through
`map-import.*` (background analysis, dry run, rollback); a nation's regions through the province importer steps. Manage's
`MapImportSection` becomes a link into the editor's flow. The separate GeoJSON import item merges into this flow.

### 9. History: realm change log

History (a section/tab of the outline or inspector, builder's call on placement within the fixed layout) shows every
saved edit on the realm map by anyone, newest first, grouped by day ("Ana moved Caphiria's border · 2h ago"). The
viewer's own recent edits undo in order; big operations (shape saves, imports, generated regions, world applies, combine,
multi-delete) have Revert. Needs a new additive model (e.g. `MapChangeLog`: realmId, userId, kind, summary, affected
feature ids, before/after payload or a pointer to the existing rollback data) written by the editor mutations, and a
realm-scoped query gated on the realm's map permission.

### 10. Player edit approvals for realm admins

Realm admins review their own realm's `MapEditRequest`s (already indexed by `realmId, status`). The queue procedures
gain a realm-scoped variant gated on the realm map permission; site admins keep the global queue (`EditQueuePanel`
stays site-admin-only, outside the realm admin's view).

### 11. World generation page

Its own full-screen page, opened from Manage ("Generate world"), not inside the editor. Guided steps over a live preview
of the realm map: ① start from a preset · ② tune (a few plain sliders, Advanced collapsed) · ③ preview and stats ·
④ apply to the whole map or a drawn area, with a review of what changes. Apply lands in History with Revert. Reuses the
World tab pieces (`panels/World*`, `useWorldApply`, `useWorldRecipe`, `useWorldPresets`, `world-apply-flow`). Same
access rule as today's World tab (realm map editors, never Ixnay). The World tab leaves the editor;
`realmWorldEditorHref` points at the new page.

### 12. Phones

Small edits only: outline and inspector as bottom `Sheet`s with detents; rename, link a nation, edit fields, approve
requests, delete. Drawing and shape tools show "Use a larger screen to edit shapes."

### 13. Player country editor

Same shell, scoped: opens drilled into the player's nation, no nation list, no linking, sovereignty or slot settings.
Wiki links and Stories become inspector sections (today's Wiki scanner and Stories tabs). Border changes still go to
approval as `MapEditRequest`s (the draft bar's Save reads "Submit for approval").

## What goes away

`EditorPanel` (tabs/docking), `EditorWorkspaceLayout`, `useEditorLayoutState` panel configs, `MapEditorToolbar` +
`BorderToolRail` (replaced by one rail), `ToolOptionsBar` + `ConnectedToolOptionsBar` + `BorderEditorToolOptions`
(replaced by the floating bar), the in-map `DrawingToolbar` / `VertexEditingToolbar` / `RouteEditingToolbar` where the
floating bar covers them, `FeaturePropertyPanel` and `properties/*Form`, `BorderEditorPanel`, `WorldCountryProfile`,
`LinkageValidationPanel` and `SovereigntyPanel` as tabs (logic reused), `MapEditorWelcomeModal`, `EditorSettingsPopover`,
`RealmMapMenu`, `RealmLabelsDialog`, `BatchActionsBar`, the `border_edit` editor mode, the World tab. Each phase deletes
what it replaces; the final sweep removes anything left without a caller.

## Left to the builder

- Phase boundaries and order (suggested: shell + outline → inspector → shape tools + draft bar → import + history +
  approvals → world page → country editor → sweep), as long as no phase ships two looks at once.
- Component and file names, reducer shapes, which existing hooks to keep.
- Panel widths and whether they resize.
- Exact shortcut letters (no clashes).
- Where History sits within the fixed layout.
- The change-log model's exact fields and retention.
- Test plan, within the repo's ratchets and gates.

## Decisions after the builder check (owner, 2026-12-01)

- **Revert: block and explain.** Every logged operation stores a before-snapshot of what it changed. Revert works only
  while nothing it touched has been edited since; otherwise History says "Edited since by <name>: revert that first" and
  links that entry. Revert never silently undoes anyone else's work. Region imports and generated regions gain snapshot
  code (they have none today); realm border imports keep their own rollback, gated the same way.
- **Player border requests: players can't move shared edges.** In the player's country editor "Move shared edges" is
  off and locked: players change their border only against unclaimed ground or the sea. A request whose shape would
  overlap a neighbour is refused before submit. Regions inside the player's own nation still follow the outline.
- **Change log scope: all editor edits; admins revert any.** Logged: every realm-map edit made through the editor and
  imports by anyone (realm admins, site admins, players' direct edits to their own nation), plus world applies. Not
  logged: background jobs (tile rebuilds, cron, the admin map pipeline, World Studio rebuilds). Realm admins (and site
  admins) can revert anything in their realm; players see History for their own nation only and revert only their own
  edits.
- **Undo: session undo + History revert.** Ctrl+Z walks the viewer's own edits from this session, including a shape save
  or bulk operation just made (undone on the server with the same "edited since" check). After the editor closes, older
  changes are reverted from History, not Ctrl+Z.
- **Builder calls (minor):** approval requests with no `realmId` (filed before realms) stay site-admin only; outline rows
  use the standard 44px `FacetRow` (the 36px figure above is withdrawn); `?editor=world` and `?editor=labels` keep
  working by redirecting to the new entries; multi-shape drafts need a new draft key (user, realm, draft) and one save
  mutation writing `MapLayer` and `Subdivision` together in a transaction.

## Owner decisions after the build (2026-12-02)

- **Players file border requests.** In the country editor a player reshapes their own nation (Reshape only, Move shared
  edges locked off, no split, merge, brush or trace) and Save reads "Submit for approval". The server lets a nation's
  owner open a border session and file a request for their own shape only; a request is refused if it would be applied
  directly, move a neighbour's border, overlap a neighbour or cross itself. Approval refits the nation's regions and is
  written to the change log.
- **Labels keep "Move to map centre"** (no drag on the map).
- **Versions:** IxWorld 4 (public 2), platform 1.5.7 (public 1.0.8).
