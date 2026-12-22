# Release 1.5.9: map editor, terrain and lore groundwork

**For:** whoever releases IxStats to production. **Written:** 2026-12-21, against `rose-garden`. **Status:** not run yet.

The one-off steps for the first release after `fa2581d99` (deployed 2026-11-15). Follow the
[release guide](../../operations/release-guide.md) for the deploy itself; the steps here go before and after its A4.
There are no new environment variables.

## Before the deploy

1. **WikiOS proof.** This release changes files the proof covers, so the committed proof is out of date. Run a fresh one
   and commit it ([wikios-proof](../../audits/wikios-proof/README.md)); it takes about two hours.
2. **Disk.** `df -h /`. The terrain step below writes about 100 MB per realm while it builds.
3. **Deploy from the new script.** Check out the release first (A3), then start `scripts/deploy-production.sh` (A4). The
   script on disk is then the one that runs these three files before the push:
   - `20261120120000_lore_canon_tiers`: canon tier tables, the prose flag on wiki links, the `lore.steward` permission and
     the redirect index. The index takes a short write lock on `wiki_articles`.
   - `20261204120000_realm_physical_version`: each realm's physical layers start at its map version.
   - `20261221120000_drop_unused_tables`: **drops sixteen tables no code uses, with their rows** (cabinet meetings and their
     agenda, attendance, decisions and action items; activity schedule; diplomatic channels; embassy upgrades; budget
     scenarios; component change log; intelligence items, briefings and recommendations; vitality snapshots). The backup
     the deploy takes first is the only copy, so check that it finished.

   The map history, draft and checkpoint tables, the manufacturer `founded` and `description` columns and the wild rivers and lakes come from the additive step and the push;
   the `prisma/manual-migrations/2026-12-*` files are the same changes for developer databases and are not needed.

4. **Two switches.** In `/admin/platform`, check that "Auto calculations" and "Discord bot sync" are on. Until this
   release they did nothing; from now on, "off" stops the scheduled recalculation and the bot's time changes.

## After the deploy, in this order

Dry run first, read the output, then write.

1. **Nations across ±180°.** `REDIS_ENABLED=false bun scripts/realms/fix-seam-nation-metrics.ts`, then again with
   `--apply`. Corrects stored areas and centroids that were measured across most of the globe.
2. **Terrain tiles.** Export the web process's `MAP_RASTER_DIR`, then for each realm with a height map (Ixnay, Eurth):
   `bun scripts/realms/build-realm-map.ts --realm <slug> --steps relief --apply`. Until this runs, a realm keeps its old
   terrain. A synthesised height grid is optional and separate: [maps.md](../../systems/maps.md), "Runbook".
3. **Stewards.** Grant `lore.steward` to the steward role in `/admin` roles. Admins count as stewards without it.
4. **Lore backfills**, from [lore-canon-tiers.md §6](../../systems/lore-canon-tiers.md), steps 4 to 7. The order matters:
   `backfill-redirects.ts`, `backfill-canon-tiers.ts`, then `backfill-render-links.ts`, which takes hours (run it in tmux; it
   resumes).

## Check

- A page linked from a nation's main page shows how it connects to that nation.
- `/maps` shows terrain when tilted, and a nation on the ±180° line has its label over its land.
- The map editor lists history, and a checkpoint can be created.
