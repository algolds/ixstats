import type { EditorFeature } from "~/hooks/map-editor/editor-types";
import {
  featureSections,
  nationStatsLine,
  sortNations,
  splitNations,
} from "~/lib/maps/editor/outline-model";

const feature = (id: string, type: EditorFeature["type"], name: string): EditorFeature => ({
  id,
  type,
  name,
  properties: {},
});

describe("outline model", () => {
  it("groups a nation's features into sections in a fixed order, sorted by name, skipping empty ones", () => {
    const sections = featureSections(
      [
        feature("c2", "city", "Venetia"),
        feature("r1", "subdivision", "Sarpedon"),
        feature("c1", "city", "Aurelia"),
        feature("p1", "peak", "Mons Alba"),
        feature("l1", "lake", "Lacus"),
        feature("g1", "gap", "Gap"),
      ],
      ""
    );
    expect(sections.map((s) => s.id)).toEqual(["regions", "cities", "places", "water"]);
    expect(sections[1]!.items.map((f) => f.name)).toEqual(["Aurelia", "Venetia"]);
    expect(sections.flatMap((s) => s.items).some((f) => f.type === "gap")).toBe(false);
  });

  it("filters features by name, ignoring case", () => {
    const sections = featureSections(
      [feature("c1", "city", "Aurelia"), feature("r1", "subdivision", "Aurel Vale")],
      "AUREL"
    );
    expect(sections.flatMap((s) => s.items.map((f) => f.id))).toEqual(["r1", "c1"]);
    expect(featureSections([feature("c1", "city", "Aurelia")], "zzz")).toEqual([]);
  });

  it("splits nations into claimed and unclaimed shapes and filters both", () => {
    const nations = [
      { displayName: "Urcea", isClaimed: true },
      { displayName: "Caphiria", isClaimed: true },
      { displayName: "Slot 4", isClaimed: false },
    ];
    expect(splitNations(nations, "")).toEqual({
      claimed: [nations[1], nations[0]],
      unclaimed: [nations[2]],
    });
    expect(splitNations(nations, "cap")).toEqual({ claimed: [nations[1]], unclaimed: [] });
  });
});

describe("sortNations", () => {
  const nations = [
    { displayName: "Urcea", areaSqKm: 500 },
    { displayName: "Caphiria", areaSqKm: 9000 },
    { displayName: "Bellona", areaSqKm: null },
  ];
  const issues: Record<string, number> = { Urcea: 0, Caphiria: 1, Bellona: 3 };
  const issueCount = (n: { displayName: string }) => issues[n.displayName] ?? 0;

  it("sorts by name", () => {
    expect(sortNations(nations, "name", issueCount).map((n) => n.displayName)).toEqual([
      "Bellona",
      "Caphiria",
      "Urcea",
    ]);
  });

  it("sorts by area, largest first, with unknown area last", () => {
    expect(sortNations(nations, "size", issueCount).map((n) => n.displayName)).toEqual([
      "Caphiria",
      "Urcea",
      "Bellona",
    ]);
  });

  it("sorts by open issues, most first", () => {
    expect(sortNations(nations, "issues", issueCount).map((n) => n.displayName)).toEqual([
      "Bellona",
      "Caphiria",
      "Urcea",
    ]);
  });

  it("does not reorder the input", () => {
    const input = [...nations];
    sortNations(input, "size", issueCount);
    expect(input).toEqual(nations);
  });
});

describe("nationStatsLine", () => {
  it("joins area, regions and people", () => {
    expect(nationStatsLine({ areaSqKm: 1204330, regionCount: 12, population: 8400000 })).toBe(
      "1,204,330 km² · 12 regions · 8.4M people"
    );
  });

  it("omits the parts it does not have", () => {
    expect(nationStatsLine({ areaSqKm: null, regionCount: 1, population: null })).toBe("1 region");
    expect(nationStatsLine({ areaSqKm: null, regionCount: 0, population: null })).toBeUndefined();
  });
});
