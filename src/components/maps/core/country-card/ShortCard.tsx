"use client";

import { api } from "~/trpc/react";
import { WikiLinkButton } from "~/components/maps/shared/WikiLinkButton";
import type { CardNation } from "~/lib/maps/country-card-state";
import { formatLngLat } from "../utils/realm-scale";
import { CardPageHeader } from "./CardPageHeader";

/** Territory with no nation record: its name, where it is, and its article when the wiki has one by that name. */
export function ShortCard({
  nation,
  onBack,
  onClose,
}: {
  nation: CardNation;
  onBack?: () => void;
  onClose: () => void;
}) {
  const { displayName, centroidLng, centroidLat } = nation;
  const { data: intro } = api.countries.getWikiRichIntro.useQuery(
    { countryName: displayName, countryId: undefined },
    { staleTime: 24 * 60 * 60_000 }
  );
  // 0,0 stands for a place that isn't known
  const isPlaced = Boolean(centroidLng || centroidLat);

  return (
    <>
      <CardPageHeader title={displayName} onBack={onBack} onClose={onClose} />
      <div className="space-y-4 p-4">
        {isPlaced && (
          <dl className="text-callout flex justify-between gap-3">
            <dt className="text-label-secondary">Location</dt>
            <dd className="text-label tabular-nums">{formatLngLat(centroidLng, centroidLat)}</dd>
          </dl>
        )}
        {intro && (
          <WikiLinkButton url={intro.wikiUrl} variant="outline" size="lg" className="w-full">
            Read the article
          </WikiLinkButton>
        )}
      </div>
    </>
  );
}
