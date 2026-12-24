"use client";

import { useState } from "react";
import { api, type RouterOutputs } from "~/trpc/react";
import { Button } from "~/components/ui/button";
import { FacetList, FacetListSection, FacetRow } from "~/components/ui/facet-list";
import { Skeleton } from "~/components/ui/skeleton";
import { sentenceCase } from "~/lib/format/sentence-case";
import { nationTerritory, type TerritoryPlace } from "~/lib/maps/nation-territory";
import { formatCompactNumber } from "~/lib/utils/format-utils";
import { CardSection, Facts, PlaceChip } from "./Facts";
import { PageState } from "./PageState";
import type { CardPageProps } from "./pages";

const RECENT = { staleTime: 10 * 60_000 };
const PLACES_SHOWN = 6;

const sameName = (a: string, b: string) =>
  a.localeCompare(b, undefined, { sensitivity: "base" }) === 0;

/** The capital by the nation's own word, else the city the map marks as one. */
const findCapital = (name: string | null, cities: TerritoryPlace[]) =>
  cities.find((c) => (name ? sameName(c.name, name) : c.isCapital));

/** Provinces or cities, the first few until the viewer asks for all. */
function PlaceList({
  title,
  empty,
  places,
  onChoose,
}: {
  title: string;
  empty: string;
  places: TerritoryPlace[];
  onChoose: (place: TerritoryPlace) => void;
}) {
  const [all, setAll] = useState(false);
  return (
    <CardSection title={title}>
      {places.length === 0 ? (
        <p className="text-body text-label-secondary">{empty}</p>
      ) : (
        <FacetList>
          <FacetListSection aria-label={title}>
            {(all ? places : places.slice(0, PLACES_SHOWN)).map((place) => (
              <FacetRow
                key={place.id}
                title={place.name}
                subtitle={place.isCapital && "Capital"}
                trailing={place.population !== null && formatCompactNumber(place.population)}
                onClick={() => onChoose(place)}
              />
            ))}
          </FacetListSection>
        </FacetList>
      )}
      {places.length > PLACES_SHOWN && (
        <Button type="button" variant="ghost" className="w-full" onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${places.length}`}
        </Button>
      )}
    </CardSection>
  );
}

/** The State page: who governs the nation and from where, and its provinces and cities, which the map shows. */
export function StatePage({
  nation: { countryId },
  overlayFeatures,
  overlayLoad,
  onFlyTo,
}: CardPageProps) {
  const summary = api.countries.getMapSummary.useQuery({ countryId }, RECENT);
  const { provinces, cities } = nationTerritory(overlayFeatures, countryId);
  const flyTo = ({ lng, lat }: TerritoryPlace) => onFlyTo(lng, lat);

  const capitalValue = (name: string | null) => {
    const city = findCapital(name, cities);
    if (city) return <PlaceChip name={city.name} onChoose={() => flyTo(city)} />;
    if (name) return name;
    return overlayLoad.loading ? <Skeleton as="span" className="block h-[1lh] w-24" /> : null;
  };
  const stateRows = (facts: RouterOutputs["countries"]["getMapSummary"]) => [
    {
      label: "Government",
      value: facts.governmentType ? sentenceCase(facts.governmentType) : null,
    },
    { label: "Leader", value: facts.leader || null },
    { label: "Capital", value: capitalValue(facts.capitalCity) },
  ];

  return (
    <div className="space-y-5">
      <PageState
        loading={summary.isPending}
        error={summary.isError}
        subject="the government"
        onRetry={() => void summary.refetch()}
      >
        {summary.data && <Facts rows={stateRows(summary.data)} />}
      </PageState>
      <PageState
        loading={overlayLoad.loading}
        error={overlayLoad.error}
        subject="the provinces and cities"
        onRetry={overlayLoad.retry}
      >
        <PlaceList
          title="Provinces"
          empty="No provinces on the map yet."
          places={provinces}
          onChoose={flyTo}
        />
        <PlaceList
          title="Main cities"
          empty="No cities on the map yet."
          places={cities}
          onChoose={flyTo}
        />
      </PageState>
    </div>
  );
}
