-- The realm map's change log (world editor History). Additive: run before deploying the world editor cleanup.
CREATE TABLE IF NOT EXISTS "map_change_log" (
  "id" TEXT NOT NULL,
  "realmId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "countryId" TEXT,
  "kind" TEXT NOT NULL,
  "summary" TEXT NOT NULL,
  "features" JSONB NOT NULL,
  "before" JSONB NOT NULL,
  "after" JSONB,
  "revertedAt" TIMESTAMP(3),
  "revertedBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "map_change_log_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "map_change_log_realmId_createdAt_idx" ON "map_change_log"("realmId", "createdAt");
CREATE INDEX IF NOT EXISTS "map_change_log_countryId_createdAt_idx" ON "map_change_log"("countryId", "createdAt");
