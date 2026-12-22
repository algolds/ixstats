ALTER TABLE "realms" ADD COLUMN IF NOT EXISTS "physicalVersion" INTEGER NOT NULL DEFAULT 0;
-- Once per realm: the deploy runs this file on every release, and a realm that has its own version keeps it.
UPDATE "realms" SET "physicalVersion" = "mapVersion" WHERE "physicalVersion" = 0;
