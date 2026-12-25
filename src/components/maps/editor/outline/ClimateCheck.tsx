"use client";

import { keepPreviousData } from "@tanstack/react-query";
import { FacetListSection, FacetRow } from "~/components/ui/facet-list";
import { useRealmMapVersion } from "~/hooks/useRealmMapVersion";
import { api, type RouterOutputs } from "~/trpc/react";
import { OutlineSection } from "./OutlineSection";

/** What the model expects beside the drawn zone. */
const TITLES: Record<
  RouterOutputs["geoEditor"]["climateCheck"]["places"][number]["reason"],
  string
> = {
  wetter: "Wetter than drawn",
  drier: "Drier than drawn",
  warmer: "Warmer than drawn",
  colder: "Colder than drawn",
  seasons: "Different seasons than drawn",
};

/**
 * Places where the drawn climate zone looks unlikely, to look at: the drawn map is law and nothing changes by itself.
 * Renders nothing when there are none. Only for a holder of the realm's `map_coastline` power.
 */
export function ClimateCheck(props: ClimateCheckProps) {
  // A list of its own per realm, so that the places kept while one is asked again are never another realm's
  return <RealmClimateCheck key={props.realm} {...props} />;
}

interface ClimateCheckProps {
  realm: string;
  onFlyTo: (lng: number, lat: number) => void;
}

function RealmClimateCheck({ realm, onFlyTo }: ClimateCheckProps) {
  const { mapVersion, error } = useRealmMapVersion(realm);
  const { data } = api.geoEditor.climateCheck.useQuery(
    { realm, mapVersion: mapVersion?.version },
    // Asked once: when the version is known, or can't be had
    { enabled: !!mapVersion || !!error, placeholderData: keepPreviousData, retry: false }
  );
  if (!data || data.total === 0) return null;
  const { total, places } = data;
  return (
    <OutlineSection id="climate-check" title="Climate check" count={total}>
      <FacetListSection
        variant="plain"
        aria-label="Climate check"
        footer={
          total > places.length ? `The largest ${places.length} of ${total} places.` : undefined
        }
      >
        {places.map((place) => (
          <FacetRow
            key={place.id}
            title={TITLES[place.reason]}
            subtitle={`${place.code}, ${place.areaKm2.toLocaleString("en-US")} km²`}
            onClick={() => onFlyTo(place.lng, place.lat)}
          />
        ))}
      </FacetListSection>
    </OutlineSection>
  );
}
