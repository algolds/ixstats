/** Reading a stored personality into the form, and the form back into the saved traits. */
import type { PersonalityFormData } from "./NPCPersonalityFormDialog";

/** The parts of a stored personality the form edits. */
interface StoredPersonality {
  name: string;
  archetype: string;
  historicalBasis?: string | null;
  historicalContext?: string | null;
  isActive: boolean;
  traits?: Partial<Record<string, number | null>> | null;
}

export function personalityToForm(personality: StoredPersonality): PersonalityFormData {
  const trait = (key: string) => personality.traits?.[key] ?? 50;
  return {
    name: personality.name,
    archetype: personality.archetype,
    historicalBasis: personality.historicalBasis || "",
    historicalContext: personality.historicalContext || "",
    isActive: personality.isActive,
    traits: {
      assertiveness: trait("assertiveness"),
      cooperativeness: trait("cooperativeness"),
      militarism: trait("militarism"),
      culturalOpenness: trait("culturalOpenness"),
      economicFocus: trait("economicFocus"),
      diplomaticTendency: 100 - trait("isolationism"),
      riskTolerance: trait("riskTolerance"),
      ideologicalRigidity: trait("ideologicalRigidity"),
    },
  };
}

/** A new personality: every trait at 50. */
export const emptyPersonalityForm = personalityToForm({
  name: "",
  archetype: "pragmatic_realist",
  isActive: true,
});

/** Isolationism is stored; the form shows its opposite, diplomatic tendency. */
export function traitsToSave({ diplomaticTendency, ...traits }: PersonalityFormData["traits"]) {
  return { ...traits, isolationism: 100 - diplomaticTendency };
}
