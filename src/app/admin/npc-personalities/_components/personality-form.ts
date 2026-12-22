/** Reading a stored personality into the form, and the form back into the saved traits. */
import type { RouterOutputs } from "~/trpc/react";
import type { PersonalityFormData } from "./NPCPersonalityFormDialog";

/** The parts of a stored personality the form edits. Each trait is a column of its own. */
type StoredPersonality = Pick<
  RouterOutputs["npcPersonalities"]["getAllPersonalities"][number],
  | "name"
  | "archetype"
  | "historicalBasis"
  | "historicalContext"
  | "isActive"
  | "assertiveness"
  | "cooperativeness"
  | "militarism"
  | "culturalOpenness"
  | "economicFocus"
  | "isolationism"
  | "riskTolerance"
  | "ideologicalRigidity"
>;

export function personalityToForm(personality: StoredPersonality): PersonalityFormData {
  return {
    name: personality.name,
    archetype: personality.archetype,
    historicalBasis: personality.historicalBasis || "",
    historicalContext: personality.historicalContext || "",
    isActive: personality.isActive,
    traits: {
      assertiveness: personality.assertiveness,
      cooperativeness: personality.cooperativeness,
      militarism: personality.militarism,
      culturalOpenness: personality.culturalOpenness,
      economicFocus: personality.economicFocus,
      diplomaticTendency: 100 - personality.isolationism,
      riskTolerance: personality.riskTolerance,
      ideologicalRigidity: personality.ideologicalRigidity,
    },
  };
}

/** A new personality: every trait at 50. */
export const emptyPersonalityForm = personalityToForm({
  name: "",
  archetype: "pragmatic_realist",
  historicalBasis: null,
  historicalContext: null,
  isActive: true,
  assertiveness: 50,
  cooperativeness: 50,
  militarism: 50,
  culturalOpenness: 50,
  economicFocus: 50,
  isolationism: 50,
  riskTolerance: 50,
  ideologicalRigidity: 50,
});

/** Isolationism is stored; the form shows its opposite, diplomatic tendency. */
export function traitsToSave({ diplomaticTendency, ...traits }: PersonalityFormData["traits"]) {
  return { ...traits, isolationism: 100 - diplomaticTendency };
}
