/**
 * The world map's address follows the nation picked on it (`/maps?country=<id>`), so the page can be shared, reloaded
 * and stepped back through.
 */

/**
 * The map's query string (no leading `?`) naming `countryId`, or no nation for null. Null takes out only `previousId`,
 * the nation last picked, or a `name` link: a nation the address has just moved to stays.
 */
export function mapQueryWithCountry(
  search: string,
  countryId: string | null,
  previousId: string | null
): string {
  const params = new URLSearchParams(search);
  const named = params.get("country");
  if (countryId === null) {
    if (previousId === null || (named !== null && named !== previousId))
      return search.replace(/^\?/, "");
    params.delete("country");
    params.delete("name");
  } else {
    if (named === countryId) return search.replace(/^\?/, "");
    params.delete("name");
    params.set("country", countryId);
  }
  // Flags without a value (`edit`) keep their short form
  return params.toString().replace(/=(?=&|$)/g, "");
}
