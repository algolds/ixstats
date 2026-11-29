-- Lore groundwork: canon tiers for IxWiki pages, the prose flag on links, and the lore.steward permission.
-- Additive and idempotent: safe to run twice and alongside other sessions on the same database.

-- AlterTable
ALTER TABLE "wiki_links" ADD COLUMN IF NOT EXISTS "isProse" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE IF NOT EXISTS "lore_page_tiers" (
    "articleId" TEXT NOT NULL,
    "baseTier" TEXT NOT NULL,
    "commonCoreRatified" BOOLEAN NOT NULL DEFAULT false,
    "ratifiedById" TEXT,
    "ratifiedAt" TIMESTAMP(3),
    "pendingBaseTier" TEXT,
    "pendingAwaiting" TEXT[],
    "pendingCommonCore" TEXT,
    "pendingRevisionId" TEXT,
    "pendingById" TEXT,
    "pendingMwAuthor" TEXT,
    "lastRevisionId" TEXT,
    "lastDeclaredBase" TEXT,
    "lastDeclaredCommonCore" BOOLEAN,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "lore_page_tiers_pkey" PRIMARY KEY ("articleId")
);

-- A database that already has the table from an earlier run of this file gets the declaration columns here
ALTER TABLE "lore_page_tiers" ADD COLUMN IF NOT EXISTS "lastDeclaredBase" TEXT;
ALTER TABLE "lore_page_tiers" ADD COLUMN IF NOT EXISTS "lastDeclaredCommonCore" BOOLEAN;

-- CreateTable
CREATE TABLE IF NOT EXISTS "lore_tier_events" (
    "id" TEXT NOT NULL,
    "articleId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "fromTier" TEXT,
    "toTier" TEXT,
    "revisionId" TEXT,
    "actorUserId" TEXT,
    "mwAuthor" TEXT,
    "note" VARCHAR(500),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lore_tier_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "lore_page_tiers_pendingBaseTier_idx" ON "lore_page_tiers"("pendingBaseTier");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "lore_tier_events_articleId_createdAt_idx" ON "lore_tier_events"("articleId", "createdAt");

-- AddForeignKey
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'lore_page_tiers_articleId_fkey') THEN
        ALTER TABLE "lore_page_tiers" ADD CONSTRAINT "lore_page_tiers_articleId_fkey" FOREIGN KEY ("articleId") REFERENCES "wiki_articles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

-- The steward permission. This only creates it: granting it to the steward role is a separate step (/admin roles)
INSERT INTO "Permission" ("id", "name", "displayName", "description", "category", "isSystem", "createdAt", "updatedAt")
VALUES ('perm_lore_steward', 'lore.steward', 'Lore steward', 'Ratifies Common Core and rules on canon tier changes', 'wiki', false, now(), now())
ON CONFLICT ("name") DO NOTHING;

-- Why-chains find the redirects into a page by the title they point at
CREATE INDEX IF NOT EXISTS "wiki_articles_source_redirectTargetSlug_idx" ON "wiki_articles"("source", "redirectTargetSlug");
