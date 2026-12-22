/**
 * Government Components Seed Script
 *
 * Migrates all 72 atomic government components from TypeScript data files to the database.
 * This script is idempotent - it uses upsert pattern based on the `componentType` field.
 *
 * Run with: npx tsx prisma/seeds/government-components.ts
 */

import { getLibraryRows } from "~/server/api/routers/governmentComponents/serializer";
import { createPrismaClient } from "~/server/prisma-client";

const prisma = createPrismaClient();

async function main() {
  console.log("\n🏛️  Starting Government Components seed...\n");

  let createdCount = 0;
  let updatedCount = 0;
  let errorCount = 0;

  const components = getLibraryRows();
  console.log(`📊 Found ${components.length} components to process\n`);

  for (const component of components) {
    try {
      const result = await prisma.governmentComponentData.upsert({
        where: { componentType: component.componentType },
        update: { ...component, updatedAt: new Date() },
        create: component,
      });

      // Check if it was created or updated by checking if createdAt and updatedAt are different
      const wasCreated = result.createdAt.getTime() === result.updatedAt.getTime();

      if (wasCreated) {
        console.log(`✅ Created component: ${component.name} (${component.componentType})`);
        createdCount++;
      } else {
        console.log(`🔄 Updated component: ${component.name} (${component.componentType})`);
        updatedCount++;
      }
    } catch (error) {
      console.error(`❌ Error processing component ${component.componentType}:`, error);
      errorCount++;
    }
  }

  console.log("\n📈 Seed Summary:");
  console.log(`  ✅ Created: ${createdCount}`);
  console.log(`  🔄 Updated: ${updatedCount}`);
  console.log(`  ❌ Errors: ${errorCount}`);
  console.log(`  📊 Total processed: ${components.length}`);

  // Verify database count
  const totalCount = await prisma.governmentComponentData.count();
  console.log(`\n🗄️  Total components in database: ${totalCount}`);

  // Show category breakdown
  const categories = await prisma.governmentComponentData.groupBy({
    by: ["category"],
    _count: true,
  });

  console.log("\n📂 Components by category:");
  for (const cat of categories) {
    console.log(`  ${cat.category}: ${cat._count}`);
  }

  console.log("\n✨ Government Components seed completed!\n");
}

main()
  .catch((e) => {
    console.error("💥 Fatal error during seed:", e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
