"use client";

import { useMemo, useState } from "react";
import { useHtmlMarkup } from "~/components/wiki-os/shared/useHtmlMarkup";
import Link from "next/link";
import dynamic from "next/dynamic";
import { CountryMapStill } from "~/components/maps/widgets/CountryMapStill";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { api } from "~/trpc/react";
import { ixstatesLinkHref } from "~/lib/system/wikios-standalone";
import { ARTICLE_STYLE_ROOT_CLASS } from "~/lib/utils/scope-template-styles";

const CountryMapEmbed = dynamic(
  () =>
    import("~/components/maps/widgets/CountryMapEmbed").then((m) => ({
      default: m.CountryMapEmbed,
    })),
  {
    ssr: false,
    loading: () => <div style={{ height: 200, background: "rgba(255,255,255,0.02)" }} />,
  }
);

/**
 * The article's country map: live, but on a touch screen a still picture until it is tapped, so reading an article
 * on a phone downloads no map code (owner ruling 2026-12-23; country pages stay live).
 */
function InfoboxCountryMap({ countryId }: { countryId: string }) {
  const touch = useMediaQuery("(pointer: coarse)");
  const [opened, setOpened] = useState(false);
  const live = (
    <CountryMapEmbed countryId={countryId} height="h-48" showNeighbors showCities interactive />
  );
  if (!touch || opened) return live;
  return <CountryMapStill countryId={countryId} onOpen={() => setOpened(true)} fallback={live} />;
}

interface InfoboxWithMapProps {
  infoboxHtml: string;
  articleTitle: string;
  /** The id of the element holding the infobox's HTML (lean mode reads it back from there). */
  markupId?: string;
}

export function InfoboxWithMap({ infoboxHtml, articleTitle, markupId }: InfoboxWithMapProps) {
  const { data: countries } = api.countries.getSelectList.useQuery(
    { search: articleTitle, limit: 5 },
    { staleTime: 10 * 60 * 1000 }
  );

  const matchedCountry = useMemo(() => {
    if (!countries || countries.length === 0) return null;
    return (
      countries.find(
        (c: { name: string }) => c.name?.toLowerCase() === articleTitle.toLowerCase()
      ) ?? null
    );
  }, [countries, articleTitle]);

  const { data: blurbData } = api.blurbs.getResponsesForCountry.useInfiniteQuery(
    { countryId: matchedCountry?.id ?? "", limit: 3 },
    {
      enabled: !!matchedCountry,
      getNextPageParam: (lastPage) => lastPage.nextCursor,
    }
  );

  const { data: measuredFacts } = api.geoEditor.countryMeasuredFacts.useQuery(
    { countryId: matchedCountry?.id ?? "" },
    { enabled: !!matchedCountry, staleTime: 5 * 60 * 1000 }
  );

  const blurbs = blurbData?.pages.flatMap((p) => p.responses) ?? [];
  // a stable object: a new one each render would write the infobox's HTML (and reload its picture) again
  const infoboxMarkup = useHtmlMarkup(infoboxHtml);

  return (
    <aside className="wikios-infobox rounded-row border-separator bg-surface border">
      <div
        id={markupId}
        className={ARTICLE_STYLE_ROOT_CLASS}
        dangerouslySetInnerHTML={infoboxMarkup}
      />
      {matchedCountry && (
        <div className="wikios-infobox-map-embed">
          <InfoboxCountryMap key={matchedCountry.id} countryId={matchedCountry.id} />
          {measuredFacts && (
            <dl
              aria-label="Measured map facts"
              className="border-separator bg-surface-secondary text-caption-1 grid grid-cols-2 gap-x-3 gap-y-1.5 border-t px-3 py-2"
            >
              {measuredFacts.measuredAreaSqKm !== null && (
                <div>
                  <dt className="text-label-secondary">Area</dt>
                  <dd className="text-label font-medium">
                    {measuredFacts.measuredAreaSqKm.toLocaleString()} km²
                  </dd>
                </div>
              )}
              {measuredFacts.coastlineKm !== null && (
                <div>
                  <dt className="text-label-secondary">Coastline</dt>
                  <dd className="text-label font-medium">
                    {measuredFacts.coastlineKm.toLocaleString()} km
                  </dd>
                </div>
              )}
              {measuredFacts.regionCount > 0 && (
                <div>
                  <dt className="text-label-secondary">Regions</dt>
                  <dd className="text-label font-medium">{measuredFacts.regionCount}</dd>
                </div>
              )}
              {measuredFacts.capital && (
                <div>
                  <dt className="text-label-secondary">Capital</dt>
                  <dd className="text-label font-medium">{measuredFacts.capital.name}</dd>
                </div>
              )}
              {measuredFacts.largestCities.length > 0 && (
                <div className="col-span-2">
                  <dt className="text-label-secondary">Largest cities</dt>
                  <dd className="text-label font-medium">
                    {measuredFacts.largestCities.map((c) => c.name).join(", ")}
                  </dd>
                </div>
              )}
            </dl>
          )}
        </div>
      )}
      {matchedCountry && blurbs.length > 0 && (
        <div className="wikios-infobox-blurbs">
          <h3 className="wikios-infobox-blurbs-title">Blurbs</h3>
          {blurbs.map((r) => (
            <Link
              key={r.id}
              href={ixstatesLinkHref(`/blurbs/${r.prompt.slug}`)}
              className="wikios-infobox-blurb-item"
            >
              <span className="wikios-infobox-blurb-prompt">{r.prompt.title}</span>
              <span className="wikios-infobox-blurb-content">{r.content}</span>
            </Link>
          ))}
          <Link href={ixstatesLinkHref("/blurbs")} className="wikios-infobox-blurbs-more">
            View all blurbs →
          </Link>
        </div>
      )}
    </aside>
  );
}
