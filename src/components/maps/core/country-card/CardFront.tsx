"use client";

import { useState, type Dispatch } from "react";
import Link from "next/link";
import { NavArrowLeft, Xmark } from "iconoir-react";
import { api } from "~/trpc/react";
import { useUser } from "~/context/auth-context";
import { useOpenCountryActions } from "~/components/shared/country-actions/CountryActionsProvider";
import { HeroDetailModal } from "~/components/shared/country-hero/CountryHeroCard";
import type { HeroModal } from "~/components/shared/country-hero/HeroSnapshotPanels";
import { PosterHeader, VitalityStrip } from "~/components/mycountry/dossier/CountryActionsHeader";
import { ShareCountryButton } from "~/components/mycountry/dossier/CountryActionsParts";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { FacetList, FacetListSection, FacetRow } from "~/components/ui/facet-list";
import { Skeleton } from "~/components/ui/skeleton";
import { sentenceCase } from "~/lib/format/sentence-case";
import type { CardAction, CardNation, CardPage } from "~/lib/maps/country-card-state";
import { stripHtml } from "~/lib/utils/sanitize-html";
import { formatCurrency } from "~/lib/utils/format-utils";
import { formatArea } from "../utils/measure-helpers";
import { CARD_PAGES } from "./pages";
import { useCardFlag } from "./useCardFlag";

type RowPage = Exclude<CardPage, "front">;
/** A row's line under its title: `undefined` while it loads, null when there is nothing to say. */
type Summary = string | null | undefined;

const ROWS: RowPage[] = ["article", "economy", "state", "relations", "land"];

/** The row that opens `page`: Back returns focus to it. */
export const cardRowId = (page: CardPage) => `country-card-row-${page}`;

/** Solid enough to read over any flag. */
const ON_FLAG = "bg-surface-elevated/85 hover:bg-surface-elevated rounded-full";

const knownPlace = (place: string | null | undefined) =>
  place && place.toLowerCase() !== "unknown" ? place : null;

function relationsSummary(sovereign: { name: string } | null, domains: number): string | null {
  if (sovereign) return `Under ${sovereign.name}`;
  if (domains === 0) return null;
  return domains === 1 ? "1 domain" : `${domains} domains`;
}

/** The rows' summaries, from queries the map warms on hover. */
function useSummaries(nation: { countryId: string; displayName: string }) {
  const { countryId, displayName } = nation;
  const recent = { staleTime: 10 * 60_000 };
  const summary = api.countries.getMapSummary.useQuery({ countryId }, recent);
  const sovereignty = api.geoSovereignty.getCountrySovereignty.useQuery({ countryId }, recent);
  const intro = api.countries.getWikiRichIntro.useQuery(
    { countryName: displayName, countryId },
    { staleTime: 24 * 60 * 60_000 }
  );

  const facts = summary.data;
  const fact = (text: string | false | 0 | null | undefined): Summary =>
    summary.isPending ? undefined : text || null;
  const rows: Record<RowPage, Summary> = {
    article: intro.isPending ? undefined : stripHtml(intro.data?.paragraphs[0] ?? "") || null,
    economy: fact(facts?.gdpPerCapita && `${formatCurrency(facts.gdpPerCapita)} per person`),
    state: fact(facts?.governmentType && sentenceCase(facts.governmentType)),
    relations: sovereignty.isPending
      ? undefined
      : relationsSummary(
          sovereignty.data?.sovereign ?? null,
          sovereignty.data?.subjects.length ?? 0
        ),
    land: fact(facts?.landArea && formatArea(facts.landArea)),
  };
  return { rows, unclaimed: facts?.claimed === false };
}

function PageRows({
  summaries,
  onOpen,
}: {
  summaries: Record<RowPage, Summary>;
  onOpen: (page: CardPage) => void;
}) {
  const pages = ROWS.flatMap((page) => {
    const entry = CARD_PAGES[page];
    return entry ? [{ page, ...entry }] : [];
  });
  if (pages.length === 0) return null;
  return (
    <FacetList>
      <FacetListSection aria-label="Pages">
        {pages.map(({ page, title, icon: Icon }) => (
          <FacetRow
            key={page}
            id={cardRowId(page)}
            leading={<Icon className="size-5" />}
            title={title}
            subtitle={
              summaries[page] === undefined ? (
                <Skeleton as="span" className="h-[1lh] w-40" />
              ) : (
                summaries[page] && <span className="block truncate">{summaries[page]}</span>
              )
            }
            accessory="chevron"
            onClick={() => onOpen(page)}
            className="min-h-16"
          />
        ))}
      </FacetListSection>
    </FacetList>
  );
}

/** The card's front page: the MyCountry poster and figures, a row per page, and the ways on. */
export function CardFront({
  nation,
  dispatch,
  onBack,
  onClose,
  onEditMap,
}: {
  nation: CardNation & { countryId: string };
  dispatch: Dispatch<CardAction>;
  /** Only when there is somewhere to go back to. */
  onBack?: () => void;
  onClose: () => void;
  onEditMap?: () => void;
}) {
  const { countryId, displayName } = nation;
  const [detail, setDetail] = useState<HeroModal | null>(null);
  const openCountryActions = useOpenCountryActions();
  const { user } = useUser();
  const { data: profile } = api.users.getProfile.useQuery(undefined, {
    enabled: !!user?.id,
    staleTime: 5 * 60_000,
  });
  const { data: country } = api.countries.getByIdBasic.useQuery({ id: countryId });
  const { data: detailRings } = api.countries.getActivityRingsData.useQuery(
    { countryId },
    { enabled: detail === "vitality", staleTime: 5 * 60_000 }
  );
  const { rows, unclaimed } = useSummaries({ countryId, displayName });
  const flag = useCardFlag(countryId, displayName);
  const isOwn = profile?.countryId === countryId;
  const slugOrId = country?.slug ?? countryId;

  return (
    // The rows scroll under the poster; in a short window, or on the phone sheet, everything does but the buttons
    <div className="flex flex-col overscroll-contain sm:min-h-0 sm:[@media(max-height:30rem)]:overflow-y-auto">
      <div className="z-raised sticky top-0 h-0 shrink-0">
        {onBack && (
          <Button
            type="button"
            variant="ghost"
            onClick={onBack}
            aria-label="Back"
            className={`${ON_FLAG} text-label-secondary absolute top-3 left-3 size-7 px-0`}
          >
            <NavArrowLeft aria-hidden />
          </Button>
        )}
        {/* The wider gap leaves room for two 44px touch targets */}
        <div className="absolute top-3 right-3 flex items-center gap-1.5 pointer-coarse:gap-4">
          <ShareCountryButton name={displayName} slugOrId={slugOrId} className={ON_FLAG} />
          {/* The phone sheet has its own Close */}
          <Button
            type="button"
            variant="ghost"
            onClick={onClose}
            aria-label="Close details"
            className={`${ON_FLAG} text-label-secondary size-7 px-0 max-sm:hidden`}
          >
            <Xmark aria-hidden />
          </Button>
        </div>
      </div>
      <PosterHeader
        size="card"
        countryId={countryId}
        name={displayName}
        isOwnCountry={isOwn}
        enabled
        region={knownPlace(country?.region) ?? knownPlace(country?.continent)}
        flag={flag}
        titleBadge={unclaimed && <Badge className="text-label">Unclaimed</Badge>}
      >
        <VitalityStrip countryId={countryId} enabled surface="solid" onOpen={setDetail} />
      </PosterHeader>

      <div className="space-y-3 px-4 pb-4 sm:min-h-0 sm:overflow-y-auto sm:overscroll-contain sm:[@media(max-height:30rem)]:shrink-0 sm:[@media(max-height:30rem)]:overflow-visible">
        <PageRows summaries={rows} onOpen={(page) => dispatch({ type: "openPage", page })} />
        <div className="grid grid-cols-2 gap-2">
          <Button asChild size="lg">
            <Link href={`/countries/${slugOrId}`}>Open profile</Link>
          </Button>
          {isOwn && onEditMap ? (
            <Button type="button" variant="outline" size="lg" onClick={onEditMap}>
              Edit map
            </Button>
          ) : (
            <Button
              type="button"
              variant="outline"
              size="lg"
              onClick={() => openCountryActions({ id: countryId, name: displayName })}
            >
              Country actions
            </Button>
          )}
        </div>
      </div>

      {detail && (
        <HeroDetailModal
          modal={detail}
          countryId={countryId}
          countryName={displayName}
          ringData={detailRings}
          onClose={() => setDetail(null)}
        />
      )}
    </div>
  );
}
