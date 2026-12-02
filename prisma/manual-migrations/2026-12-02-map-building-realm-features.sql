-- Batch 3: Building the map — realm-owned rivers and lakes (border-crossing, edited by realm admins only).
-- Existing nation rivers/lakes retain their countryId unchanged. Additive; run before deploying Batch 3.
ALTER TABLE "named_rivers" ALTER COLUMN "countryId" DROP NOT NULL;
ALTER TABLE "named_rivers" ADD COLUMN IF NOT EXISTS "realmId" TEXT;
CREATE INDEX IF NOT EXISTS "named_rivers_realmId_status_idx" ON "named_rivers"("realmId", "status");

ALTER TABLE "named_lakes" ALTER COLUMN "countryId" DROP NOT NULL;
ALTER TABLE "named_lakes" ADD COLUMN IF NOT EXISTS "realmId" TEXT;
CREATE INDEX IF NOT EXISTS "named_lakes_realmId_status_idx" ON "named_lakes"("realmId", "status");
