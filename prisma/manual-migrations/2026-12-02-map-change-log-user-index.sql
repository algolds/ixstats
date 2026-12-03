-- Undo/Redo look up a viewer's newest entries in a realm (map change log). Additive.
CREATE INDEX IF NOT EXISTS "map_change_log_realmId_userId_createdAt_idx" ON "map_change_log"("realmId", "userId", "createdAt");
