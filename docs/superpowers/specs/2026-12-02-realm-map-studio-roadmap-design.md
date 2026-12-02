# Realm map studio roadmap: replacing Photoshop master maps

Status: design, agreed with the owner in question rounds on 2026-12-02. Builds on
`2026-12-01-world-editor-cleanup-design.md` (the editor shell, change log and approvals now on rose-garden).

## Intent

A realm's map admins (founder, officers with the Map power) should never again need Photoshop or Illustrator to make,
extend and keep a master map current. Every nation's data already lives in IxStates; the map editor becomes the
worldbuilding OS's tool for the realm's map: create, modify, draft big changes (a new continent), build on the existing
map, and publish output that stays in sync everywhere (wiki, country pages, exports). It keeps people on platform.

## Goals

- Make, extend and maintain a realm map entirely in the editor, from a blank coast to print-ready output.
- Prepare big changes privately in drafts and publish them as one reviewed, revertable change.
- Output (exports, embeds, nation maps) that updates itself when the map changes.
- One source of truth: map and nation data stay in sync across IxStates.

## Non-goals (owner rejected)

- Free thematic vector layers (war fronts, trade zones, cultural areas).
- Viewing the map at a past date / IxTime-tied border history.
- A bot re-uploading renders to ixwiki.com File pages.

## Anti-goals

- A half-finished change visible to players.
- Any map edit silently overwriting someone else's work or deleting a player's nation record.
- A second, parallel map pipeline that drifts from the live map (exports and embeds render from the same data).

## Constraints

- Everything in `CLAUDE.md` (Facet, bun, no global typecheck, no builds, additive DB changes, import direction, ratchets,
  complexity limits). Production DB untouched; additive SQL in `prisma/manual-migrations/`.
- Target scale: up to ~300 nations and a few thousand regions per realm.
- Realm scoping (`realmId` on map rows, `editableMapRealmId`, `viewerRealmId`) is the backbone; reuse it.

## Approaches considered (drafts)

- **A. A draft is a hidden copy of the realm map (picked).** Starting a draft copies the realm's map rows into a private
  draft realm and snapshots the live map. Every editor tool already works per realm, so all of them work in a draft
  unchanged. Publishing is a three-way merge (snapshot, live now, draft): untouched changes apply, conflicts are shown on
  the map for the admin to choose, and the result lands as one History entry. Checkpoints reuse the snapshot engine;
  preview links show the draft realm read-only.
- B. A draft as a layer of pending changes over the live map. Lighter storage, but every read (editor, exports, embeds)
  would have to merge the layer; touches most map code and is easy to get subtly wrong.

## Batches (each its own plan, branch and review; each merges and works on its own)

### Batch 1: Polish and navigation

- **Tool variants in the rail.** Each rail slot shows its last-used variant's icon with a corner mark when it has more;
  click-and-hold, right-click or the mark opens a flyout beside the rail listing the variants with shortcuts. Direct
  shortcuts for variants (for example L for lasso). The floating dock keeps only real settings (brush size and source,
  snap, grid, lasso shape, region split) and the shape draft bar.
- **History is the undo timeline.** Undo / Ctrl+Z reverts the viewer's newest saved, not-yet-undone edit through the
  guarded server revert (works across sessions; "Edited since by …" stops it). Redo / Ctrl+Shift+Z re-applies by
  reverting that revert; the redo chain clears when anything new is saved. In-progress drawing keeps its local step
  undo (last point, waypoint, split point). In the list: own entries marked, a "you are here" line above the entry Undo
  would act on, undone entries greyed with "Undone", internal revert entries hidden. The in-memory session history
  (`useMapHistory`) goes.
- **History filters:** Mine / Everyone, nation, kind (borders, regions, places, labels, imports); server-side.
- **Sidebar folding:** every outline section (Needs attention, Nations, Unclaimed shapes, each feature section, Labels,
  Layers) folds and remembers its state per browser; a button folds the whole outline to a thin strip with Map and History
  as icons (remembered).
- **Breadcrumbs:** Realm › Nation › Feature in the top bar, each step clickable to go up (with the draft guard).
- **Outline ↔ map sync:** the selected nation or feature is highlighted in the outline and scrolled into view; hovering a
  row outlines it on the map.
- **One inspector header:** icon, name, kind, close; the same for nation, feature, placement, label and request.
- **Quieter save status:** "Saved" fades after about 3 s; "Saving…" and errors stay.
- **Nation stats in the outline:** area, population, region count on each nation row; sort by name, size, most issues.
- **Search everything:** the top-bar search finds nations, regions, cities, places and labels across the realm, and
  coordinates (for example `41.9, 12.5`), from either outline level.

### Batch 2: Drafts and checkpoints

- Named drafts of the realm map (several may exist); edits in a draft are private to realm admins.
- Preview: compare a draft against the live map; read-only preview links for chosen players or the whole realm.
- Publish: three-way merge with a conflict review on the map; one History entry; revertable. Discard deletes the draft.
- Checkpoints: full snapshots of the realm map, 10 per realm (oldest dropped); restore is one guarded History entry.
- What changed since / Compare: pick a date or checkpoint; its borders dashed over today's, with a list of differences.

### Batch 3: Building the map

- Draw a new nation from scratch (snapping to neighbours and coast), then link or create its nation.
- Delete a nation's shape: shape and its regions go, the nation record stays (shapeless, under Needs attention), cities and
  places inside become unlinked and are listed in the confirmation; one revertable entry.
- Recolour a nation in the inspector (synced with the nation, batch 5).
- Coastline editing: grow or cut land, add or remove islands; nations and regions clipped at once; the realm's terrain
  rebuild is queued in the background with a "Terrain updating" note until done.
- Trace over an uploaded image (align to the globe, opacity control).
- Move, rotate or scale a selected area (continent or group of nations) keeping shared borders intact.
- Generate terrain in a drawn area: the Generate world steps limited to the area, blending into surrounding relief.
- Realm-owned rivers, lakes and routes that can cross borders, edited by realm admins only; players keep their nation's;
  existing ones stay with their nation.

### Batch 4: Output

- Saved map styles per realm (political, physical, regional…: colours, label fonts, what shows); admins pick one as the
  realm's default view on /maps (viewers can still switch layers).
- Print-quality export from templates (poster, wiki banner, atlas page) with area, style, size/DPI and toggles for title,
  legend, scale bar, compass, insets (editable text); rendered on the server; PNG, SVG, PDF.
- Live embeds in WikiOS articles (interactive and static), always current.
- Permanent image URLs per map/style/area that always serve the latest render (usable on classic ixwiki.com).
- Automatic locator and detail maps per nation on IxStates country pages and MyCountry, regenerated on border change.

### Batch 5: Sync and control

- Nation identity one source both ways: name, flag, map colour.
- Measured facts (area, coastline length, regions, capital, largest cities) flow to country pages and wiki infoboxes; a
  realm setting chooses "map is the source" or "players state their own" (mismatches under Needs attention); default map
  for new realms, current behaviour for existing ones.
- Feature ↔ wiki article links kept matched (the wiki scanner, made automatic).
- Whole-map export (nations, regions, cities, places, water, labels) as GeoJSON.
- Per-officer permissions: the founder grants import, revert of others' edits, approve requests and generate worlds
  separately; existing Map officers keep what they have; new powers (coastline, delete shapes, restore checkpoints)
  start founder-only.

### Batch 6: Working together

- Live presence (who is in the editor, which nation they have selected) on the existing live map-update channel.
- Soft lock while reshaping: "Ana is reshaping this" and a warning before starting a draft on the same nation.
- Map notes pinned to a spot or nation, realm admins only, listed under Needs attention until resolved.
- Players notified when their request is approved or rejected, with the review note.

## Left to the builder

Component names, file split, store shapes, exact shortcuts (no clashes), migration details (additive), test plans,
tile/render strategy within the scale target. Each batch gets its own plan; later batches may refine this document.
