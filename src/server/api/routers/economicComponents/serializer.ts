import { ATOMIC_ECONOMIC_COMPONENTS } from "~/lib/economy/atomic-data";

/**
 * Components from the ATOMIC_ECONOMIC_COMPONENTS code library. The library only defines what the
 * simulation and the admin catalog read; the neutral values here fill the remaining fields, which
 * are required columns of EconomicComponentData.
 */
export function getLibraryComponents() {
  return Object.values(ATOMIC_ECONOMIC_COMPONENTS).map((comp) => ({
    ...comp,
    governmentSynergies: [] as string[],
    governmentConflicts: [] as string[],
    taxImpact: { optimalCorporateRate: 0, optimalIncomeRate: 0, revenueEfficiency: 1 },
    sectorImpact: {} as Record<string, number>,
    employmentImpact: {
      ...comp.employmentImpact,
      participationModifier: 1,
      wageGrowthModifier: 1,
    },
    implementationCost: 0,
    requiredCapacity: 0,
    color: "gray",
    metadata: { ...comp.metadata, timeToImplement: "", technologyRequired: false },
    usageCount: 0,
    isActive: true,
  }));
}

/** The library as EconomicComponentData rows (JSON columns encoded, isActive and usageCount left to the defaults). */
export function getLibraryRows() {
  return getLibraryComponents().map((comp) => ({
    componentType: comp.type,
    name: comp.name,
    description: comp.description,
    category: comp.category,
    effectiveness: comp.effectiveness,
    synergies: JSON.stringify(comp.synergies),
    conflicts: JSON.stringify(comp.conflicts),
    governmentSynergies: JSON.stringify(comp.governmentSynergies),
    governmentConflicts: JSON.stringify(comp.governmentConflicts),
    taxImpact: JSON.stringify(comp.taxImpact),
    sectorImpact: JSON.stringify(comp.sectorImpact),
    employmentImpact: JSON.stringify(comp.employmentImpact),
    implementationCost: comp.implementationCost,
    maintenanceCost: comp.maintenanceCost,
    requiredCapacity: comp.requiredCapacity,
    color: comp.color,
    iconName: comp.type.toLowerCase(),
    metadata: JSON.stringify(comp.metadata),
  }));
}
