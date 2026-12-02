-- Undo timeline (world editor batch 1): group one user action's entries and link reverts to what they undid.
-- Additive; run after 2026-12-01-map-change-log.sql and before deploying batch 1.
ALTER TABLE "map_change_log" ADD COLUMN IF NOT EXISTS "groupId" TEXT;
ALTER TABLE "map_change_log" ADD COLUMN IF NOT EXISTS "revertOf" TEXT;
CREATE INDEX IF NOT EXISTS "map_change_log_groupId_idx" ON "map_change_log"("groupId");
