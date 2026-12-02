# World editor cleanup: implementation rulings and deferred minors

Every call made on the owner's behalf during the build (from the execution ledger), each with what it costs if wrong.

Task 1: Ruling: place→label variant maps to no EditorMode yet — Task 7 adds the label placement mode — cost if wrong: label variant inert until Task 7
Task 2: Ruling: edit-* modes map to the Select slot (they mean "a placed feature is selected") — Task 1 test amended — cost if wrong: rail highlights Select while a city form is open.
Task 2: Ruling: SlotContext gains hasNation (region/place/water need a nation; replaces getDisabledTools) — spec says cities/regions belong to a nation — cost if wrong: realm labels (Task 7) must bypass for place→label.
Task 2: Ruling: World, Queue, Wiki, Stories, Links and Sovereign tabs are unreachable on the branch until Tasks 3/4/9/11/14 rehome them; old option bars stay under the top bar until Task 5 — intermediate branch state only — cost if wrong: none if later tasks land.
Task 2: Ruling: shell tests written after the components; each verified by mutation (EDGE class removed, dock null-guard removed → failures) — cost if wrong: weaker proof than test-first.
Task 2: Ruling: ShapeBorderMode spelled as a literal union, not Exclude<> (tsgo widened the Exclude at the call site) — cost if wrong: none.
Task 2: Ruling: plugin system reduced to guide snapping (toolbar items and key routing moved to tool-slots + the keyboard hook) — cost if wrong: none; no other plugin consumer.
Task 3: Ruling: drill level is derived from activeCountryId (no outline reducer) — CLAUDE.md "derive before storing" — cost if wrong: none.
Task 3: Ruling: unclaimed shapes are listed as their own outline group, not as Needs-attention items — claimable slots are meant to be unclaimed, flagging all would be noise — cost if wrong: admins must scan the Unclaimed group.
Task 3: Ruling: missing-wiki attention covers regions only (cities too noisy; nation wiki titles not loaded) — cost if wrong: nations without articles not surfaced.
Task 3: Ruling: gaps appear in attention only while "Check for gaps" is on (gap computation is the editor's existing on-demand calc) — cost if wrong: one extra click.
Task 3: Ruling: the old Links panel's auto-match and sync-all buttons move to the Needs-attention footer — cost if wrong: none.
Task 4: Ruling: fields the server never saved (city founded year/elevation, region area/colour, place icon-on-edit/lore, peak prominence) are dropped — they silently vanished before — cost if wrong: an owner who wanted them must add server columns first.
Task 4: Ruling: Region select only when placing a city (city/POI updates cannot change region server-side; the old edit-mode select silently did nothing) — cost if wrong: moving a city between regions needs a server change.
Task 4: Ruling: SmartPlacement removed (hardcoded fake suggestion names); terrain summary kept — cost if wrong: none.
Task 4: Ruling: BorderEditorPanel kept in the inspector during shape editing until Task 5 folds brush target / merge targets into the dock — cost if wrong: one more task carries it.
Task 4: Ruling: route drawing/path editing keeps TransportPropertyForm as the Route tool's inspector content (it is a tool panel, not a property form) — cost if wrong: route tool still looks like its own panel.
Task 4: Ruling: country editor overview (DocumentInspector) replaced by the empty-state jobs until Task 14 gives the country editor its nation view — cost if wrong: branch-only gap.
Task 4: Ruling: option lists moved to src/lib/maps/editor/option-lists.ts (lib must not import components) — cost if wrong: none.
Task 4: Ruling: shape-property saves no longer toast success (spec: quiet saves); failures still toast — cost if wrong: none.
Task 5: Ruling: shared edges controlled by a moveSharedEdges flag on startBorderDrag/useBorderEditor (default on; country editor shows it off and locked) — cost if wrong: the server still accepts neighborUpdates from players until Task 14 enforces it.
Task 5: Ruling: the map's drawing/reshape/route controls portal into the dock (found via [data-editor-dock] inside the viewport) rather than lifting their hook state up — smallest change — cost if wrong: dock order relies on order-last classes.
Task 5: Ruling: in-progress draw points are not part of the tool-switch guard (they live inside EditorMap); dirty borders and region reshapes are — cost if wrong: switching tools mid-drawing drops the points, as before.
Task 5: Ruling: transform popover's Simplify and Smooth removed (the old bar never forwarded them — they did nothing) — cost if wrong: none.
Task 5: Ruling: region shape variants limited to reshape and split (merge is Combine regions in multi-select; brush/trace are nation-border tools) — cost if wrong: none.
Task 5: Ruling: "Move to coordinates" input dropped; the inspector's scrubbable coordinate input covers it — cost if wrong: one less way to type coordinates.
Task 6: Ruling: region fitting/carving never deletes a region left with no ground (it stays and shows under Needs attention) — deleting player data silently is the anti-goal — cost if wrong: an admin deletes it by hand.
Task 6: Ruling: the player guard on neighbour updates is deferred to Task 14 — submitBorderEdit is realm-map-editor only today, so no player can send neighbour shapes yet — cost if wrong: none until a player path exists.
Task 6: Ruling: carved region areas use the flat calculateArea (as other subdivision writes do), not the realm radius — cost if wrong: region areas on small planets are off until the realm's Recompute areas runs.
Task 6: Ruling: the issues list is computed client-side from the draft and the loaded neighbour shapes; slivers are detached pieces under 5 km², overlaps over 1 km² — cost if wrong: thresholds may need tuning.
Task 7: Ruling: labels are moved with "Move to map centre" (the old dialog's behaviour), not dragged on the map — realm labels are drawn by the world map's own label layer, so dragging needs layer hit-testing on the shared map — cost if wrong: owner may want drag later.
Task 7: Ruling: label focus is stored with the nation selected at the time and shows only while that nation (or none) stays selected and no feature is selected — derived invalidation, no sync effect — cost if wrong: none.
Task 8: Ruling: History lists the server change log only; the old session-only undo list (HistoryPanel) is removed — Ctrl+Z still walks the session — cost if wrong: no visible list of unsaved session steps.
Task 8: Ruling: every History entry offers Revert (guarded), not only big operations — one rule is simpler and the guard protects others' work — cost if wrong: more revert buttons than the spec described.
Task 8: Ruling: Undo covers only the latest border save (as a server revert); older saves are reverted from History — cost if wrong: a second Ctrl+Z after two border saves does nothing for the older one.
Task 8: Ruling: the clone DB got the table via additive SQL (prisma/manual-migrations/2026-12-01-map-change-log.sql), not db push (the clone lags the schema; push could drop columns) — cost if wrong: none.
Task 8: Ruling: account erasure anonymises MapChangeLog.userId/revertedBy to "erased" and keeps the map snapshots — cost if wrong: owner may prefer deleting entries.
Task 8: Ruling: wiring of feature/linkage/region-generation writes delegated to a Haiku subagent (Task 8b) — border saves are wired here.
Task 9: Ruling: approve/reject logic stays in queue.ts as shared functions (approveEditRequest/rejectEditRequest) rather than moving ~250 lines into a module; the realm guard is in src/server/modules/maps/edit-requests.ts — cost if wrong: router stays thicker than arch.md wants.
Task 9: Ruling: approvals log only the target row (rows a request creates are not known in advance) — cost if wrong: reverting an approved create leaves the created row.
Task 10: Ruling: the nation-regions path hands off to the existing region import wizard (import-provinces mode) rather than re-hosting its steps in the sheet — cost if wrong: two surfaces for importing regions.
Task 10: Ruling: the sheet's open state is the address (&import, &mapImportJob), so Manage and the wiki panel link into it — cost if wrong: none.
Task 14: Ruling: players still cannot edit their nation's outline — submitBorderEdit is realm-map-editor only and no player request path exists today; adding one is new server work the spec assumed existed — cost if wrong: owner must decide whether players should file border requests (open item in the final message).
Final: Ruling: I6 remainder — generation.ts can still partly write when clipping throws mid-loop (pre-existing behaviour; withMapChange is not wrapped in one transaction because border saves open their own) — cost if wrong: a failed region generation leaves some regions unlogged.
Final: Ruling: I9 remainder — following an in-app link with an unsaved region reshape still loses it (no router-level guard; border drafts autosave) and the prompt offers Discard/Cancel, Save stays in the dock — cost if wrong: rare lost reshape.
Final: minor (deferred): CONFLICT message is a toast, not a link to the conflicting entry; History shows 50 entries and has no "load more".
Final: minor (deferred): edited-since check runs before the restore transaction (TOCTOU); entries in the same millisecond never block each other.
Final: minor (deferred): a restore writes back the old updatedAt, so an old border draft could be offered back over a reverted shape.
Final: minor (deferred): commitProvinceImport with replaceExisting unlinks cities/places/peaks without logging them.
Final: minor (deferred): snapshots keep submittedBy/reviewedBy Clerk ids after account erasure.
