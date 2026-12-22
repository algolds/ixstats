/**
 * Economic Components Seed Script
 *
 * Migrates all 27 atomic economic components from TypeScript data files to the database.
 * This script is idempotent - it uses upsert pattern based on the `componentType` field.
 *
 * Run with: npx tsx prisma/seeds/economic-components.ts
 */

import { getLibraryRows } from "~/server/api/routers/economicComponents/serializer";
import { createPrismaClient } from "~/server/prisma-client";

const prisma = createPrismaClient();

async function main() {
  console.log("\n💰 Starting Economic Components seed...\n");

  let createdCount = 0;
  let updatedCount = 0;
  let errorCount = 0;

  // Track components by category for summary
  const categoryStats: Record<string, number> = {};

  const components = getLibraryRows();
  console.log(`📊 Found ${components.length} economic components to process\n`);

  for (const component of components) {
    try {
      // Track category stats
      categoryStats[component.category] = (categoryStats[component.category] || 0) + 1;

      const result = await prisma.economicComponentData.upsert({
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

  // Print summary
  console.log("\n" + "=".repeat(60));
  console.log("📊 Economic Components Seed Summary\n");
  console.log(`✅ Created: ${createdCount}`);
  console.log(`🔄 Updated: ${updatedCount}`);
  console.log(`❌ Errors: ${errorCount}`);
  console.log(`📦 Total Processed: ${createdCount + updatedCount}`);

  console.log("\n📂 Components by Category:");
  for (const [category, count] of Object.entries(categoryStats)) {
    console.log(`   ${category}: ${count}`);
  }

  console.log("=".repeat(60) + "\n");

  // Fetch and display sample records
  console.log("📋 Sample Economic Components:\n");
  const sampleComponents = await prisma.economicComponentData.findMany({
    take: 5,
    orderBy: { effectiveness: "desc" },
    select: {
      componentType: true,
      name: true,
      category: true,
      effectiveness: true,
      implementationCost: true,
    },
  });

  sampleComponents.forEach((comp, idx) => {
    console.log(`${idx + 1}. ${comp.name}`);
    console.log(`   Type: ${comp.componentType}`);
    console.log(`   Category: ${comp.category}`);
    console.log(`   Effectiveness: ${comp.effectiveness}`);
    console.log(`   Cost: $${comp.implementationCost.toLocaleString()}`);
    console.log("");
  });
}

main()
  .catch((e) => {
    console.error("❌ Seed script failed:", e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
