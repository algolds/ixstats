/** Every archetype's exchange modifier applies: four of the six were keyed by display name and never matched. */
import {
  NPCCulturalParticipation,
  type NPCParticipationContext,
} from "~/lib/diplomacy/npc-cultural-participation";
import type { NPCPersonality } from "~/lib/diplomacy/npc-personality";

const enthusiasm = (archetype: NPCPersonality["archetype"]) => {
  const traits = {
    assertiveness: 50,
    cooperativeness: 50,
    economicFocus: 50,
    culturalOpenness: 50,
    riskTolerance: 50,
    ideologicalRigidity: 50,
    militarism: 50,
    isolationism: 50,
  };
  const context = {
    npcCountryName: "Testland",
    npcPersonality: { archetype, traits, confidence: 80 } as NPCPersonality,
    relationshipStrength: 40,
    exchangeType: "technology",
    exchangeDetails: { economicCost: 0 },
    existingExchanges: 0,
    historicalSuccess: 50,
  } as NPCParticipationContext;
  return NPCCulturalParticipation.evaluateParticipation(context).enthusiasmLevel;
};

it.each([
  ["cultural_diplomat", 10],
  ["peaceful_merchant", 20],
  ["aggressive_expansionist", 10],
  ["cautious_isolationist", -10],
  ["pragmatic_realist", 20],
  ["ideological_hardliner", 10],
] as const)("%s moves a technology exchange by %i", (archetype, bonus) => {
  expect(enthusiasm(archetype)).toBe(50 + bonus);
});
