import { declaredTier, effectiveTier } from "~/lib/lore/canon-tiers";

describe("declaredTier", () => {
  it("is canon with no marker", () => {
    expect(declaredTier("Plain article.")).toEqual({
      base: "canon",
      commonCore: false,
      markers: [],
    });
  });

  it("reads the draft, future and non-canon markers", () => {
    expect(declaredTier("{{WIP}}\ntext").base).toBe("draft");
    expect(declaredTier("{{FutureLore}}").base).toBe("future");
    expect(declaredTier("{{AbandonLore}}").base).toBe("non_canon");
    expect(declaredTier("{{NonCanon}}").base).toBe("non_canon");
  });

  it("compares template names case-insensitively, with underscores as spaces", () => {
    expect(declaredTier("{{wip}}").base).toBe("draft");
    expect(declaredTier("{{ wip }}").base).toBe("draft");
    expect(declaredTier("{{Abandon_Lore}}").base).toBe("canon");
  });

  it("reads any '<name> WIP' variant as draft", () => {
    expect(declaredTier("{{Urcea WIP}}").base).toBe("draft");
    expect(declaredTier("{{Kir_WIP}}").base).toBe("draft");
    expect(declaredTier("{{WIPE}}").base).toBe("canon");
  });

  it("lets the lowest tier win", () => {
    expect(declaredTier("{{WIP}}{{NonCanon}}").base).toBe("non_canon");
    expect(declaredTier("{{FutureLore}}{{WIP}}").base).toBe("future");
  });

  it("reads Common Core from the category and keeps the other markers", () => {
    expect(declaredTier("[[Category:Common Core]]{{WIP}}")).toMatchObject({
      base: "draft",
      commonCore: true,
    });
    expect(declaredTier("[[Category:Common_Core]]").commonCore).toBe(true);
    expect(declaredTier("[[:Category:Common Core]]").commonCore).toBe(false);
  });

  it("ignores templates nested inside other templates", () => {
    expect(declaredTier("{{Infobox country|note={{WIP}}}}").base).toBe("canon");
  });

  it("resolves template redirects before matching", () => {
    expect(declaredTier("{{Baustelle}}", (n) => (n === "Baustelle" ? "WIP" : n)).base).toBe(
      "draft"
    );
  });

  it("lists the markers it matched", () => {
    expect(declaredTier("{{WIP}}{{Urcea WIP}}[[Category:Common Core]]").markers).toEqual([
      "WIP",
      "Urcea WIP",
      "Category:Common Core",
    ]);
  });
});

describe("effectiveTier", () => {
  it("is common_core only once ratified", () => {
    expect(effectiveTier({ baseTier: "draft", commonCoreRatified: true })).toBe("common_core");
    expect(effectiveTier({ baseTier: "draft", commonCoreRatified: false })).toBe("draft");
  });
});
