import { nationsOf } from "~/lib/lore/page-nations";

const C = [
  { id: "u", name: "Urcea", wikiPageTitle: "Urcea" },
  { id: "c", name: "Caphiria", wikiPageTitle: "Caphiria" },
];

describe("nationsOf", () => {
  it("matches categories named exactly like a nation, in input order", () => {
    expect(nationsOf("[[Category:Caphiria]][[Category:Urcea]]", "War of X", C)).toEqual(["u", "c"]);
  });

  it("matches the nation's own hub page", () => {
    expect(nationsOf("text", "Urcea", C)).toEqual(["u"]);
  });

  it("matches the hub title however it is spelled", () => {
    expect(nationsOf("text", "urcea", C)).toEqual(["u"]);
  });

  it("does not match longer category names", () => {
    expect(nationsOf("[[Category:History of Urcea]]", "X", C)).toEqual([]);
  });

  it("does not count a category link as membership", () => {
    expect(nationsOf("[[:Category:Urcea]]", "X", C)).toEqual([]);
  });

  it("counts a nation once when both category and hub match", () => {
    expect(nationsOf("[[Category:Urcea]]", "Urcea", C)).toEqual(["u"]);
  });

  it("skips a nation with no wiki page title", () => {
    expect(nationsOf("text", "Other", [{ id: "n", name: "Nowhere", wikiPageTitle: null }])).toEqual(
      []
    );
  });
});
