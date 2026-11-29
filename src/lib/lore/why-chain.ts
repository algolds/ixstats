/**
 * Why-chain tie-break (design spec, "Why-chains", "Ties"): of the paths found from the hubs to a page, the one whose
 * hub is one of the page's own nations wins, then the shortest, then the hub title alphabetically. Pure.
 */

export interface FoundChain {
  hubId: string;
  /** The id of the country whose main page is the hub. */
  hubNation: string;
  hubTitle: string;
  /** Article ids from the hub to the page, both ends included. */
  path: string[];
}

/** The article ids of the winning path, or null when no hub reached the page. */
export function pickChain(
  found: ReadonlyArray<FoundChain>,
  pageNations: ReadonlySet<string>
): string[] | null {
  const ranked = [...found].sort(
    (a, b) =>
      Number(pageNations.has(b.hubNation)) - Number(pageNations.has(a.hubNation)) ||
      a.path.length - b.path.length ||
      Number(a.hubTitle > b.hubTitle) - Number(a.hubTitle < b.hubTitle)
  );
  return ranked[0]?.path ?? null;
}
