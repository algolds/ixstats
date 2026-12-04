/**
 * The selected nation's slice of the realm's open work: its pending player requests and the pending claims on it.
 * The realm-wide lists come from the server; these keep the ones about one nation.
 */

/** The selected shape: its feature id, its MapLayer row id once loaded, and its linked country. */
export interface NationRef {
  featureId: string;
  layerId: string | null;
  countryId: string | null;
}

/** A request about the nation: filed by its country, or filed against its shape. */
export function nationRequests<T extends { countryId: string; targetId: string | null }>(
  requests: readonly T[],
  nation: NationRef
): T[] {
  return requests.filter(
    (r) =>
      (nation.countryId !== null && r.countryId === nation.countryId) ||
      (nation.layerId !== null && r.targetId === nation.layerId)
  );
}

/** A claim on the nation in this realm: on its country, or on its shape. */
export function nationClaims<
  T extends {
    countryId: string | null;
    mapLayerFeatureId: string | null;
    realm: { slug: string };
  },
>(claims: readonly T[], realmSlug: string | null, nation: NationRef): T[] {
  if (!realmSlug) return [];
  return claims.filter(
    (c) =>
      c.realm.slug === realmSlug &&
      ((nation.countryId !== null && c.countryId === nation.countryId) ||
        c.mapLayerFeatureId === nation.featureId)
  );
}

/** Who filed a claim, as the claim review shows it: an approved wiki name, else a proven sister-wiki account. */
export function claimantName(user: {
  wikiNameClaims: readonly { name: string }[];
  wikiAccountLinks: readonly { username: string }[];
}): string {
  return user.wikiNameClaims[0]?.name ?? user.wikiAccountLinks[0]?.username ?? "A player";
}
