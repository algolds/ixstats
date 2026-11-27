/**
 * A page's nations (design spec, "Ownership"): the countries whose name matches a category on the page, plus the
 * country whose wiki page is the page itself. Exact names only. Pure.
 */
import { categoryLinks } from "~/lib/wiki-os/api-compat/scan";
import { canonicalizeTitle } from "~/lib/wiki-os/core/title";

export interface NationRef {
  id: string;
  name: string;
  wikiPageTitle: string | null;
}

function canonical(raw: string): string | null {
  return canonicalizeTitle(raw)?.title ?? null;
}

/** The ids of the nations a page belongs to, in the order of `countries`. */
export function nationsOf(
  wikitext: string,
  title: string,
  countries: readonly NationRef[]
): string[] {
  const categories = new Set<string>();
  for (const { name } of categoryLinks(wikitext, 500)) {
    const category = canonical(`Category:${name}`);
    if (category) categories.add(category);
  }
  const pageTitle = canonical(title);
  return countries
    .filter((country) => {
      const category = canonical(`Category:${country.name}`);
      if (category !== null && categories.has(category)) return true;
      return (
        pageTitle !== null &&
        country.wikiPageTitle !== null &&
        canonical(country.wikiPageTitle) === pageTitle
      );
    })
    .map((country) => country.id);
}
