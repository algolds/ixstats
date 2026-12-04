import { claimantName, nationClaims, nationRequests } from "~/lib/maps/editor/nation-changes";
import { nationFitBounds } from "~/lib/maps/editor/nation-bounds";

const nation = { featureId: "caphiria", layerId: "ml_1", countryId: "c_1" };

describe("a nation's open work", () => {
  it("keeps requests filed by its country or against its shape", () => {
    const requests = [
      { id: "own", countryId: "c_1", targetId: null },
      { id: "shape", countryId: "c_2", targetId: "ml_1" },
      { id: "other", countryId: "c_2", targetId: "ml_9" },
    ];
    expect(nationRequests(requests, nation).map((r) => r.id)).toEqual(["own", "shape"]);
    expect(nationRequests(requests, { featureId: "wild", layerId: null, countryId: null })).toEqual(
      []
    );
  });

  it("keeps claims in this realm on its country or its shape, never another realm's", () => {
    const claims = [
      { id: "country", countryId: "c_1", mapLayerFeatureId: null, realm: { slug: "eurth" } },
      { id: "shape", countryId: null, mapLayerFeatureId: "caphiria", realm: { slug: "eurth" } },
      { id: "elsewhere", countryId: "c_1", mapLayerFeatureId: null, realm: { slug: "ixnay" } },
      { id: "other", countryId: "c_2", mapLayerFeatureId: "urcea", realm: { slug: "eurth" } },
    ];
    expect(nationClaims(claims, "eurth", nation).map((c) => c.id)).toEqual(["country", "shape"]);
    expect(nationClaims(claims, null, nation)).toEqual([]);
  });

  it("names a claimant by approved wiki name, then sister-wiki account", () => {
    expect(
      claimantName({ wikiNameClaims: [{ name: "Aldo" }], wikiAccountLinks: [{ username: "x" }] })
    ).toBe("Aldo");
    expect(claimantName({ wikiNameClaims: [], wikiAccountLinks: [{ username: "x" }] })).toBe("x");
    expect(claimantName({ wikiNameClaims: [], wikiAccountLinks: [] })).toBe("A player");
  });
});

describe("a nation's fit bounds", () => {
  it("reads a stored box, unwraps one across ±180 and refuses a malformed one", () => {
    expect(nationFitBounds([1, 2, 3, 4])).toEqual([1, 2, 3, 4]);
    expect(nationFitBounds([170, -5, -170, 5])).toEqual([170, -5, 190, 5]);
    expect(nationFitBounds([1, 2, "3", 4])).toBeNull();
    expect(nationFitBounds(null)).toBeNull();
  });
});
