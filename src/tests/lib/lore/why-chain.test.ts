/** @jest-environment node */
import { pickChain, type FoundChain } from "~/lib/lore/why-chain";

function chain(hubTitle: string, hubNation: string, length: number): FoundChain {
  const path = Array.from({ length }, (_, i) => `${hubTitle}-${i}`);
  return { hubId: path[0]!, hubNation, hubTitle, path };
}

describe("pickChain", () => {
  it("returns null for an empty list", () => {
    expect(pickChain([], new Set())).toBeNull();
  });

  it("prefers a hub of the page's own nation at depth 3 over a foreign hub at depth 1", () => {
    const own = chain("Urcea", "n-urcea", 4);
    const foreign = chain("Aurelia", "n-aurelia", 2);
    expect(pickChain([foreign, own], new Set(["n-urcea"]))).toEqual(own.path);
  });

  it("prefers the shorter path among equals", () => {
    const long = chain("Aurelia", "n-a", 4);
    const short = chain("Zeta", "n-z", 3);
    expect(pickChain([long, short], new Set())).toEqual(short.path);
  });

  it("falls back to the hub title alphabetically", () => {
    const b = chain("Brevia", "n-b", 3);
    const a = chain("Aurelia", "n-a", 3);
    expect(pickChain([b, a], new Set())).toEqual(a.path);
  });

  it("does not reorder its input", () => {
    const list = [chain("B", "n-b", 3), chain("A", "n-a", 3)];
    pickChain(list, new Set());
    expect(list.map((c) => c.hubTitle)).toEqual(["B", "A"]);
  });
});
