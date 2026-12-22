/** What the scenario, NPC personality and manufacturer forms turn into when they are saved. */
import {
  choiceToDraft,
  defaultChoiceFormData,
  defaultScenarioFormData,
  draftToChoice,
  scenarioPayload,
} from "~/lib/admin/diplomatic-scenario-transforms";
import {
  personalityToForm,
  traitsToSave,
} from "~/app/admin/npc-personalities/_components/personality-form";
import { DEFAULT_MANUFACTURER_FORM, manufacturerPayload } from "~/lib/military/manufacturer-utils";

it("saves difficulty and time frame as tags, and restarts the expiry", () => {
  jest.useFakeTimers({ now: new Date("2026-12-22T12:00:00Z") });
  const form = {
    ...defaultScenarioFormData(),
    difficulty: "critical",
    timeFrame: "urgent",
    country1Id: "c1",
    country2Id: "c2",
  };
  const payload = scenarioPayload(form, []);
  jest.useRealTimers();

  expect(payload.tags).toEqual(["diplomatic_incident", "critical", "urgent"]);
  expect(payload.expiresAt).toEqual(new Date("2026-12-25T12:00:00Z"));
  expect(payload).toMatchObject({ country1Id: "c1", country2Id: "c2" });
});

it("keeps a choice's JSON as typed, and refuses what is not a JSON object", () => {
  const choice = { ...defaultChoiceFormData(), id: "c", effects: { trade: 5 } };
  const draft = choiceToDraft(choice);
  expect(draftToChoice(draft)).toEqual(choice);
  expect(draftToChoice({ ...draft, effectsJson: '{"trade": 6}' })?.effects).toEqual({ trade: 6 });
  expect(draftToChoice({ ...draft, effectsJson: "" })?.effects).toEqual({});
  for (const effectsJson of ['{"trade": ', "[1]", "null", "5"]) {
    expect(draftToChoice({ ...draft, effectsJson })).toBeNull();
  }
});

it("clears a manufacturer's emptied fields", () => {
  const form = { ...DEFAULT_MANUFACTURER_FORM, name: "Acme", country: "Urcea" };
  expect(manufacturerPayload(form)).toEqual({
    name: "Acme",
    country: "Urcea",
    specialty: "",
    founded: null,
    description: null,
    isActive: true,
  });
  expect(manufacturerPayload({ ...form, founded: 1901 }).founded).toBe(1901);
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
    historicalBasis: null,
    historicalContext: null,
    isActive: true,
    ...stored,
  });

  expect(form.traits.diplomaticTendency).toBe(10);
  expect(traitsToSave(form.traits)).toEqual(stored);
});
