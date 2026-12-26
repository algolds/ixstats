"use client";

import { CountryLink } from "~/components/shared/country-actions/CountryLink";
import { Skeleton } from "~/components/ui/skeleton";
import {
  Xmark as X,
  MapPin,
  Group as Users,
  OpenBook as BookOpen,
  Bank as Landmark,
  OpenNewWindow as ExternalLink,
  Bookmark as BookMarked,
  Calendar,
} from "iconoir-react";
import { api } from "~/trpc/react";
import type { SelectedFeature } from "./IxWorldMap";
import { MapCardFrame } from "./MapCardFrame";
import { useIsMobile } from "~/hooks/useIsMobile";
import { formatPopulation } from "~/lib/utils/format-utils";
import { Button } from "~/components/ui/button";
import { Stat } from "~/components/ui/stat";
import { Card } from "~/components/ui/card";
import { WikiLinkButton } from "~/components/maps/shared/WikiLinkButton";
import { parseWikiSource } from "~/lib/wiki-os/config";
import { useMapRealm } from "./MapRealmContext";

interface FeatureInfoPanelProps {
  feature: SelectedFeature;
  onClose: () => void;
  onOpenStoryModal?: (pinId: string) => void;
}

/** What sort of place it is: a stored type or category in words. */
function placeKind({ featureType, cityType, category }: SelectedFeature): string {
  if (featureType === "capital") return "Capital";
  const kind =
    featureType === "city"
      ? cityType || "City"
      : category || (featureType === "storyPin" ? "Story pin" : "Place");
  const words = kind.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const PlaceLine = ({ feature }: { feature: SelectedFeature }) => (
  <p className="text-label-secondary text-footnote">
    {placeKind(feature)} · {feature.countryName}
  </p>
);

function FeaturePeekContent({ feature }: { feature: SelectedFeature }) {
  return (
    <div className="flex items-center gap-3">
      <MapPin className="text-blue h-5 w-5 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">
        <h3 className="text-label text-headline truncate">{feature.name}</h3>
        <PlaceLine feature={feature} />
      </div>
    </div>
  );
}

function FeatureHeaderIcon({ feature }: { feature: SelectedFeature }) {
  if (feature.featureType === "storyPin") {
    return <BookMarked className="text-wiki h-4 w-4 shrink-0" aria-hidden />;
  }
  if (feature.featureType === "city" || feature.featureType === "capital") {
    return (
      <MapPin
        className={`h-4 w-4 shrink-0 ${feature.isCapital ? "text-yellow" : "text-blue"}`}
        aria-hidden
      />
    );
  }
  return <Landmark className="text-label-secondary h-4 w-4 shrink-0" aria-hidden />;
}

/** Desktop-only header (mobile uses the sheet's peek header). */
function FeatureHeader({ feature, onClose }: { feature: SelectedFeature; onClose: () => void }) {
  return (
    <div className="border-separator flex items-center justify-between border-b px-4 py-3">
      <div className="flex items-center gap-2 overflow-hidden">
        <FeatureHeaderIcon feature={feature} />
        <div className="min-w-0">
          <h3 className="text-label text-title-3 truncate">{feature.name}</h3>
          <PlaceLine feature={feature} />
        </div>
      </div>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        onClick={onClose}
        aria-label="Close"
        className="text-label-secondary h-8 w-8 shrink-0 rounded-full"
      >
        <X aria-hidden />
      </Button>
    </div>
  );
}

function StoryPinDetails({
  feature,
  onOpenStoryModal,
}: {
  feature: SelectedFeature;
  onOpenStoryModal?: (pinId: string) => void;
}) {
  return (
    <div className="mb-3 space-y-2">
      {(feature.ixTimeYear || feature.eraLabel) && (
        <div className="text-label text-caption flex items-center gap-2">
          <Calendar className="text-wiki h-3.5 w-3.5" aria-hidden />
          <span>
            {feature.ixTimeYear && `Year ${feature.ixTimeYear}`}
            {feature.ixTimeYear && feature.eraLabel && " · "}
            {feature.eraLabel}
          </span>
        </div>
      )}
      {onOpenStoryModal && feature.id && (
        <Button
          variant="secondary"
          size="sm"
          className="w-full"
          onClick={() => onOpenStoryModal(feature.id)}
        >
          <BookMarked aria-hidden />
          Read the story
        </Button>
      )}
    </div>
  );
}

export function FeatureInfoPanel({ feature, onClose, onOpenStoryModal }: FeatureInfoPanelProps) {
  const isMobile = useIsMobile();
  const realm = useMapRealm();

  // Fetch wiki intro on demand (only if wikiPageTitle is set), asking the stored wiki when known
  const preferredWiki = feature.wikiSource ? parseWikiSource(feature.wikiSource) : undefined;
  const { data: wikiIntro, isLoading: wikiLoading } = api.geoWiki.getFeatureWikiIntro.useQuery(
    { wikiPageTitle: feature.wikiPageTitle!, realm, wiki: preferredWiki },
    {
      enabled: !!feature.wikiPageTitle,
      staleTime: 5 * 60_000,
      gcTime: 30 * 60_000,
    }
  );

  const isCity = feature.featureType === "city" || feature.featureType === "capital";
  const isStoryPin = feature.featureType === "storyPin";

  return (
    <MapCardFrame
      label="Place details"
      onClose={onClose}
      peekContent={<FeaturePeekContent feature={feature} />}
    >
      {!isMobile && <FeatureHeader feature={feature} onClose={onClose} />}

      <div className="min-h-0 overflow-y-auto p-4">
        {wikiLoading && feature.wikiPageTitle && (
          <div className="mb-3 space-y-2">
            <Skeleton className="h-3 w-full rounded-xs" />
            <Skeleton className="h-3 w-4/5 rounded-xs" />
            <Skeleton className="h-3 w-3/5 rounded-xs" />
          </div>
        )}

        {wikiIntro?.extract && (
          <div className="mb-3">
            <p className="text-label-secondary text-footnote line-clamp-5 leading-relaxed">
              {wikiIntro.extract}
            </p>
          </div>
        )}

        {isCity && feature.population != null && (
          <Card className="mb-3 px-3 py-2">
            <Stat
              size="sm"
              label="Population"
              value={formatPopulation(feature.population)}
              icon={<Users className="size-3.5" />}
            />
          </Card>
        )}

        {!isCity && !isStoryPin && feature.description && (
          <Card className="mb-3 px-3 py-2">
            <p className="text-label text-footnote leading-relaxed">{feature.description}</p>
          </Card>
        )}

        {isStoryPin && <StoryPinDetails feature={feature} onOpenStoryModal={onOpenStoryModal} />}

        <div className="mt-4 flex flex-col gap-2">
          {wikiIntro?.wikiUrl && (
            <WikiLinkButton url={wikiIntro.wikiUrl} externalIcon variant="outline" size="sm">
              <BookOpen aria-hidden />
              Read the article
            </WikiLinkButton>
          )}
          {feature.countrySlug && (
            <Button asChild size="sm" className="bg-tint text-on-tint hover:bg-tint-hover">
              <CountryLink country={{ slug: feature.countrySlug, name: feature.countryName }}>
                Open {feature.countryName}
                <ExternalLink aria-hidden />
              </CountryLink>
            </Button>
          )}
        </div>
      </div>
    </MapCardFrame>
  );
}
