ALTER TABLE "realms" ADD COLUMN IF NOT EXISTS "physicalVersion" INTEGER NOT NULL DEFAULT 0;
UPDATE "realms" SET "physicalVersion" = "mapVersion";
