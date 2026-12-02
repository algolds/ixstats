-- Realm map drafts and checkpoints (world editor batch 2).
-- Additive: run after 2026-12-02-map-change-log-groups.sql and before deploying batch 2.
CREATE TABLE IF NOT EXISTS "map_checkpoints" (
  "id" TEXT NOT NULL,
  "realmId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "createdBy" TEXT NOT NULL,
  "snapshot" JSONB NOT NULL,
  "summary" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "map_checkpoints_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "map_checkpoints_realmId_createdAt_idx" ON "map_checkpoints"("realmId", "createdAt");

CREATE TABLE IF NOT EXISTS "map_drafts" (
  "id" TEXT NOT NULL,
  "sourceRealmId" TEXT NOT NULL,
  "draftRealmId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "createdBy" TEXT NOT NULL,
  "baseSnapshot" JSONB NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'open',
  "previewToken" TEXT,
  "previewScope" TEXT NOT NULL DEFAULT 'off',
  "previewUserIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "publishedAt" TIMESTAMP(3),
  "publishedBy" TEXT,
  "publishChangeId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "map_drafts_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "map_drafts_draftRealmId_key" ON "map_drafts"("draftRealmId");
CREATE UNIQUE INDEX IF NOT EXISTS "map_drafts_previewToken_key" ON "map_drafts"("previewToken");
CREATE INDEX IF NOT EXISTS "map_drafts_sourceRealmId_status_idx" ON "map_drafts"("sourceRealmId", "status");
