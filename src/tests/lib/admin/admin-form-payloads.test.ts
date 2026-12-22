/** What the scenario and NPC personality forms turn into when they are saved. */
import {
  defaultScenarioFormData,
  scenarioPayload,
} from "~/lib/admin/diplomatic-scenario-transforms";
import {
  personalityToForm,
  traitsToSave,
} from "~/app/admin/npc-personalities/_components/personality-form";

it("saves difficulty and time frame as tags, and restarts the expiry", () => {
  jest.useFakeTimers({ now: new Date("2026-12-22T12:00:00Z") });
  const form = { ...defaultScenarioFormData(), difficulty: "critical", timeFrame: "urgent" };
  const payload = scenarioPayload(form, []);
  jest.useRealTimers();

  expect(payload.tags).toEqual(["diplomatic_incident", "critical", "urgent"]);
  expect(payload.expiresAt).toEqual(new Date("2026-12-25T12:00:00Z"));
  // An update cannot move a scenario to other countries, so they are not in the shared part.
  expect(Object.keys(payload)).not.toEqual(expect.arrayContaining(["country1Id"]));
});

it("shows isolationism as its opposite and saves it back unchanged", () => {
  const stored = {
    assertiveness: 0,
    cooperativeness: 10,
    militarism: 20,
    culturalOpenness: 30,
    economicFocus: 40,
    riskTolerance: 60,
    ideologicalRigidity: 70,
    isolationism: 90,
  };
  const form = personalityToForm({
    name: "Realist",
    archetype: "pragmatic_realist",
    isActive: true,
    traits: stored,
  });

  expect(form.traits.diplomaticTendency).toBe(10);
  expect(traitsToSave(form.traits)).toEqual(stored);
});
