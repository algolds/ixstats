import { useEffect, useRef } from "react";
import { useRealmMapVersion } from "~/hooks/useRealmMapVersion";
import { mapQueryWithCountry } from "~/lib/maps/map-address";
import { api } from "~/trpc/react";
import type { SelectedCountry } from "../IxWorldMap";

const hrefWith = (query: string) => `${window.location.pathname}${query ? `?${query}` : ""}`;

/**
 * Keeps the map page's address and its picked nation together. Returns the map's `onCountrySelect`: a pick adds a
 * history entry (Back returns to the nation before), closing one changes the entry in place. A `country` link without
 * a `realm` gets the realm of its nation when that is not the one the viewer's map opens on.
 */
export function useMapAddress(countryId: string | undefined, realm: string | undefined) {
  const previousId = useRef<string | null>(null);
  const pending = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(pending.current), []);

  const adoptable = !!countryId && !realm;
  const { mapVersion } = useRealmMapVersion(undefined, adoptable);
  const { data: geo } = api.geoCore.getCountryGeometry.useQuery(
    { countryId: countryId! },
    { enabled: adoptable, staleTime: 30 * 60_000 }
  );
  const home = geo?.country?.realm;
  const adopted =
    adoptable && home && mapVersion && home.id !== mapVersion.realmId ? home.slug : null;
  useEffect(() => {
    if (!adopted) return;
    const params = new URLSearchParams(window.location.search);
    params.set("realm", adopted);
    window.history.replaceState(null, "", hrefWith(params.toString()));
  }, [adopted]);

  // One gesture can clear a nation and pick another: only the last word reaches the address.
  return (country: SelectedCountry | null) => {
    clearTimeout(pending.current);
    pending.current = setTimeout(() => {
      const id = country?.countryId ?? null;
      const search = window.location.search;
      const query = mapQueryWithCountry(search, id, previousId.current);
      previousId.current = id;
      if (query === search.replace(/^\?/, "")) return;
      // A `?name=` link becoming its `?country=` is the same nation, not a new step
      const step = id !== null && !new URLSearchParams(search).has("name");
      window.history[step ? "pushState" : "replaceState"](null, "", hrefWith(query));
    }, 0);
  };
}
