/** @jest-environment node */
import { proseTargets } from "~/lib/lore/prose-links";

describe("proseTargets", () => {
  it("returns the canonical titles of the links written in the wikitext, not template output", () => {
    expect(
      proseTargets("See [[urcea|U]] and [[Culture_of_Urcea#Food]] {{Urcea navbox}}", "ixwiki")
    ).toEqual(new Set(["Urcea", "Culture of Urcea"]));
  });

  it("is empty for text with no links", () => {
    expect(proseTargets("Nothing to see.", "ixwiki")).toEqual(new Set());
  });

  it("skips a target MediaWiki would refuse", () => {
    expect(proseTargets("[[<bad>]] and [[Kiravia]]", "ixwiki")).toEqual(new Set(["Kiravia"]));
  });
});
