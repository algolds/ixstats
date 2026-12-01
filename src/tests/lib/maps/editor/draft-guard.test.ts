import { draftSummary, hasUnsavedShapeWork } from "~/lib/maps/editor/draft-guard";

describe("shape drafts", () => {
  it("names what a draft changes", () => {
    expect(draftSummary("Caphiria", [])).toBe("Caphiria · 1 shape changed");
    expect(draftSummary("Caphiria", ["Urcea"])).toBe("Caphiria + Urcea · 2 shapes changed");
    expect(draftSummary("Caphiria", ["Urcea", "Kirav", "Talahar"])).toBe("Caphiria + 3 neighbours · 4 shapes changed");
  });

  it("counts a dirty border or an unsaved region reshape as work that would be lost", () => {
    const none = { shapeDirty: false, reshapeDirty: false };
    expect(hasUnsavedShapeWork(none)).toBe(false);
    expect(hasUnsavedShapeWork({ ...none, shapeDirty: true })).toBe(true);
    expect(hasUnsavedShapeWork({ ...none, reshapeDirty: true })).toBe(true);
  });
});
