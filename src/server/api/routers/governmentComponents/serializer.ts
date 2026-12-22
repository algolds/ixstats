import { ATOMIC_COMPONENTS } from "~/lib/government/atomic-data";

/**
 * Components from the ATOMIC_COMPONENTS code library. The library only defines what the simulation
 * and the admin catalog read; the neutral values here fill the remaining fields, which are
 * required columns of GovernmentComponentData.
 */
export function getLibraryComponents() {
  return Object.values(ATOMIC_COMPONENTS).map((comp) => ({
    ...comp,
    implementationCost: 0,
    requiredCapacity: 0,
    prerequisites: [] as string[],
    color: "gray",
    metadata: { ...comp.metadata, timeToImplement: "", technologyRequired: false },
    usageCount: 0,
    isActive: true,
  }));
}

/** The library as GovernmentComponentData rows (JSON columns encoded, isActive and usageCount left to the defaults). */
export function getLibraryRows() {
  return getLibraryComponents().map((comp) => ({
    componentType: comp.type,
    name: comp.name,
    description: comp.description,
    category: comp.category,
    effectiveness: comp.effectiveness,
    implementationCost: comp.implementationCost,
    maintenanceCost: comp.maintenanceCost,
    requiredCapacity: comp.requiredCapacity,
    synergies: JSON.stringify(comp.synergies),
    conflicts: JSON.stringify(comp.conflicts),
    prerequisites: JSON.stringify(comp.prerequisites),
    metadata: JSON.stringify(comp.metadata),
    color: comp.color,
    iconName: comp.type.toLowerCase(),
  }));
}
