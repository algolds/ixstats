"use client";

import { CountryLink } from "~/components/shared/country-actions/CountryLink";
import { Skeleton } from "~/components/ui/skeleton";
import { memo } from "react";
import {
  OpenBook as BookOpen,
  OpenNewWindow as ExternalLink,
  MapPin,
  NavArrowRight as ChevronRight,
  NavArrowLeft as ChevronLeft,
  Eye,
} from "iconoir-react";
import dynamic from "next/dynamic";
import remarkGfm from "remark-gfm";

import { STORY_PIN_COLORS } from "~/lib/maps/story-pin-icons";
import { TimelineEraBadge } from "~/components/maps/shared/TimelineEraBadge";

import { useStoryPinModalState } from "~/components/maps/core/hooks/useStoryPinModalState";
import { StoryPinLightbox } from "~/components/maps/core/components/StoryPinLightbox";
import { StorylineTimeline } from "~/components/maps/core/components/StorylineTimeline";
import { RelatedPinCard } from "~/components/maps/core/components/RelatedPinCard";
import { getCategoryIcon, IMPORTANCE_LABELS } from "~/components/maps/core/utils/story-pin-helpers";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { WikiLinkButton } from "~/components/maps/shared/WikiLinkButton";
import { Sheet, SheetContent, SheetTitle } from "~/components/ui/sheet";
import { FACET_PROSE } from "~/components/maps/shared/facet-prose";
import { cn } from "~/lib/utils/cn";
import { Card } from "~/components/ui/card";
import { assetUrl } from "~/lib/base-path";

const ReactMarkdown = dynamic(() => import("react-markdown"), { ssr: false });

type StoryPinData = NonNullable<ReturnType<typeof useStoryPinModalState>["data"]>;
type StoryPin = NonNullable<StoryPinData["pin"]>;
type WikiEnrichment = StoryPinData["wikiEnrichment"];

interface StoryPinModalProps {
  pinId: string;
  onClose: () => void;
  onFlyTo?: (lng: number, lat: number) => void;
  onNavigateToPin?: (pinId: string) => void;
}

const PHOTO_BUTTON_CLASS =
  "border-separator rounded-control shrink-0 overflow-hidden border transition-transform hover:scale-105";

function StoryPinContent({ pin }: { pin: StoryPin }) {
  return (
    <div className={cn(FACET_PROSE, "prose-sm prose-p:text-label prose-img:rounded-control")}>
      {pin.contentFormat === "markdown" ? (
        <ReactMarkdown remarkPlugins={[remarkGfm]}>{pin.content}</ReactMarkdown>
      ) : (
        pin.content?.split("\n\n").map((para, i) => <p key={i}>{para}</p>)
      )}
    </div>
  );
}

function StoryGallery({
  title,
  photos,
  wikiImages,
  onOpen,
}: {
  title: string;
  photos: string[];
  wikiImages: NonNullable<NonNullable<WikiEnrichment>["images"]>;
  onOpen: (src: string) => void;
}) {
  const items = [
    ...photos.map((url, i) => ({
      key: `photo-${i}`,
      src: url,
      thumb: url,
      alt: `${title} image ${i + 1}`,
    })),
    ...wikiImages.slice(0, 8).map((img, i) => ({
      key: `wiki-${i}`,
      src: img.url,
      thumb: img.thumbUrl || img.url,
      alt: img.title,
    })),
  ];
  return (
    <div>
      <h3 className="text-subhead text-label-secondary mb-2 flex items-center gap-2">
        <Eye className="size-3.5" aria-hidden /> Gallery
      </h3>
      <div className="flex gap-2 overflow-x-auto pb-2">
        {items.map((item) => (
          <button
            type="button"
            key={item.key}
            onClick={() => onOpen(item.src)}
            className={PHOTO_BUTTON_CLASS}
          >
            <img src={item.thumb} alt={item.alt} className="h-24 w-32 object-cover" />
          </button>
        ))}
      </div>
    </div>
  );
}

function StoryPinHeader({
  pin,
  heroImage,
}: {
  pin: StoryPin;
  heroImage: string | null | undefined;
}) {
  const { category, storyline } = pin;
  // Category colour is map data (it matches the pin drawn on the map).
  const color = STORY_PIN_COLORS[category];
  const CategoryIcon = getCategoryIcon(category);
  const hasStoryline = storyline && storyline.pins.length > 1;

  return (
    <div className="shrink-0">
      {heroImage && (
        <div className="h-48 w-full overflow-hidden sm:h-56">
          <img
            src={assetUrl(heroImage) ?? undefined}
            alt={pin.title}
            className="h-full w-full object-cover"
          />
        </div>
      )}

      <div className="px-5 pt-4 pr-12 pb-4">
        <div className="mb-2 flex items-center gap-2">
          <Badge variant="outline" className="capitalize">
            <CategoryIcon style={color ? { color } : undefined} aria-hidden />
            {category}
          </Badge>
          {pin.importance >= 1 && (
            <Badge variant="warning">{IMPORTANCE_LABELS[pin.importance]}</Badge>
          )}
        </div>
        <SheetTitle className="text-title-2 sm:text-title-1">{pin.title}</SheetTitle>
        <div className="text-footnote mt-1 flex flex-wrap items-center gap-2">
          <span className="text-label-secondary">{pin.country.name}</span>
          {(pin.ixTimeYear != null || pin.eraLabel) && (
            <TimelineEraBadge
              eraLabel={pin.eraLabel ?? undefined}
              ixTimeYear={pin.ixTimeYear ?? undefined}
              category={category}
            />
          )}
        </div>
        {hasStoryline && (
          <p className="text-label-secondary text-footnote mt-1">
            {storyline.title} · Event {storyline.pins.findIndex((p) => p.id === pin.id) + 1} of{" "}
            {storyline.pins.length}
          </p>
        )}
      </div>
    </div>
  );
}

function WikiIntroCard({ intro, wikiUrl }: { intro: string; wikiUrl: string | null | undefined }) {
  return (
    <Card variant="well" className="p-4">
      <h3 className="text-subhead text-label-secondary mb-2 flex items-center gap-2">
        <BookOpen className="size-3.5" aria-hidden />
        From the wiki
      </h3>
      <p className="text-label text-footnote leading-relaxed">{intro}</p>
      {wikiUrl && (
        <WikiLinkButton url={wikiUrl} externalIcon variant="link" size="xs" className="mt-1 px-0">
          Read full article
        </WikiLinkButton>
      )}
    </Card>
  );
}

function StoryPinSidebar({
  storyline,
  pinId,
  relatedPins,
  onNavigate,
}: {
  storyline: StoryPin["storyline"] | null;
  pinId: string;
  relatedPins: StoryPinData["relatedPins"];
  onNavigate: (pinId: string) => void;
}) {
  return (
    <div className="w-full space-y-4 lg:w-60 lg:shrink-0">
      {storyline && (
        <StorylineTimeline
          pins={storyline.pins}
          currentPinId={pinId}
          storylineTitle={storyline.title}
          storylineColor={storyline.color}
          onNavigate={onNavigate}
        />
      )}

      {relatedPins && relatedPins.length > 0 && (
        <div>
          <h3 className="text-subhead text-label-secondary mb-2">Related events</h3>
          <div className="space-y-2">
            {relatedPins.slice(0, 5).map((rp) => (
              <RelatedPinCard key={rp.id} pin={rp} onNavigate={onNavigate} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function StoryPinFooter({
  pin,
  wikiUrl,
  storylineIdx,
  storylineLength,
  onFlyTo,
  onGoToStorylinePin,
}: {
  pin: StoryPin;
  wikiUrl: string | null | undefined;
  /** Index of this pin within a multi-pin storyline, -1 when it has none. */
  storylineIdx: number;
  /** Pin count of a multi-pin storyline, 0 when it has none. */
  storylineLength: number;
  onFlyTo: () => void;
  onGoToStorylinePin: (offset: number) => void;
}) {
  return (
    <div className="border-separator flex shrink-0 flex-wrap items-center gap-2 border-t px-5 py-3">
      {wikiUrl && (
        <WikiLinkButton url={wikiUrl} variant="outline" size="sm">
          <BookOpen aria-hidden />
          Read on WikiOS
        </WikiLinkButton>
      )}
      {pin.country.slug && (
        <Button asChild variant="outline" size="sm">
          <CountryLink country={{ slug: pin.country.slug, name: pin.country.name }}>
            View {pin.country.name}
            <ExternalLink aria-hidden />
          </CountryLink>
        </Button>
      )}
      <Button size="sm" onClick={onFlyTo} className="bg-tint text-on-tint hover:bg-tint-hover">
        <MapPin aria-hidden />
        Fly to location
      </Button>
      {storylineIdx > 0 && (
        <Button variant="secondary" size="sm" onClick={() => onGoToStorylinePin(-1)}>
          <ChevronLeft aria-hidden />
          Previous
        </Button>
      )}
      {storylineLength > 0 && storylineIdx < storylineLength - 1 && (
        <Button variant="secondary" size="sm" onClick={() => onGoToStorylinePin(1)}>
          Next
          <ChevronRight aria-hidden />
        </Button>
      )}
    </div>
  );
}

/** Flatten the fetched pin into the values the modal renders. */
function getStoryPinView(pin: StoryPin, data: StoryPinData) {
  const { wikiEnrichment, relatedPins } = data;
  const photos = (pin.photos as string[] | null) ?? [];
  const wikiUrl = wikiEnrichment?.wikiUrl;
  // Only multi-pin storylines get a timeline and previous/next navigation.
  const storyline = pin.storyline && pin.storyline.pins.length > 1 ? pin.storyline : null;
  return {
    pin,
    wikiEnrichment,
    relatedPins,
    photos,
    wikiImages: wikiEnrichment?.images ?? [],
    wikiUrl,
    heroImage: pin.thumbnailUrl ?? wikiEnrichment?.thumbnailUrl ?? photos[0],
    storyline,
    storylineIdx: storyline ? storyline.pins.findIndex((p) => p.id === pin.id) : -1,
  };
}

export const StoryPinModal = memo(function StoryPinModal({
  pinId,
  onClose,
  onFlyTo,
  onNavigateToPin,
}: StoryPinModalProps) {
  const state = useStoryPinModalState({ pinId, onClose, onFlyTo, onNavigateToPin });
  const handleOpenChange = (open: boolean) => !open && onClose();

  if (state.isLoading) {
    return (
      <Sheet open onOpenChange={handleOpenChange}>
        <SheetContent size="wide" className="overflow-y-auto p-8">
          <SheetTitle className="sr-only">Loading story</SheetTitle>
          <Skeleton className="rounded-control-sm h-6 w-48" />
          <div className="mt-2 space-y-3">
            <Skeleton className="rounded-row h-40 w-full" />
            <Skeleton className="h-4 w-3/4 rounded-xs" />
            <Skeleton className="h-4 w-1/2 rounded-xs" />
          </div>
        </SheetContent>
      </Sheet>
    );
  }

  if (!state.data?.pin) {
    return (
      <Sheet open onOpenChange={handleOpenChange}>
        <SheetContent size="wide" className="p-8">
          <SheetTitle className="text-title-3">
            {state.error ? "Could not load story" : "Story pin not found"}
          </SheetTitle>
          <p className="text-label-secondary text-body mt-2">
            {state.error
              ? "There was a problem loading this story pin. Please try again."
              : "This story pin may have been removed or is unavailable."}
          </p>
          <Button variant="outline" size="sm" onClick={onClose} className="mt-4">
            Close
          </Button>
        </SheetContent>
      </Sheet>
    );
  }
  const view = getStoryPinView(state.data.pin, state.data);

  const { pin, wikiEnrichment, relatedPins, photos, wikiImages, wikiUrl } = view;
  const { storyline, storylineIdx } = view;
  const goToStorylinePin = (offset: number) =>
    state.handleNavigatePin(storyline!.pins[storylineIdx + offset]!.id);

  return (
    <>
      {state.lightboxSrc && (
        <StoryPinLightbox
          src={state.lightboxSrc}
          alt="Story pin image"
          onClose={() => state.setLightboxSrc(null)}
        />
      )}

      <Sheet open onOpenChange={handleOpenChange}>
        <SheetContent size="wide" className="flex flex-col gap-0 overflow-hidden p-0">
          <StoryPinHeader pin={pin} heroImage={view.heroImage} />

          <div className="border-separator min-h-0 flex-1 overflow-y-auto border-t">
            <div className="flex flex-col gap-6 p-5 lg:flex-row">
              <div className="min-w-0 flex-1 space-y-5">
                {pin.content && <StoryPinContent pin={pin} />}

                {wikiEnrichment?.intro && (
                  <WikiIntroCard intro={wikiEnrichment.intro} wikiUrl={wikiUrl} />
                )}

                {(photos.length > 0 || wikiImages.length > 0) && (
                  <StoryGallery
                    title={pin.title}
                    photos={photos}
                    wikiImages={wikiImages}
                    onOpen={state.setLightboxSrc}
                  />
                )}
              </div>

              <StoryPinSidebar
                storyline={storyline}
                pinId={pin.id}
                relatedPins={relatedPins}
                onNavigate={state.handleNavigatePin}
              />
            </div>
          </div>

          <StoryPinFooter
            pin={pin}
            wikiUrl={wikiUrl}
            storylineIdx={storylineIdx}
            storylineLength={storyline?.pins.length ?? 0}
            onFlyTo={state.handleFlyTo}
            onGoToStorylinePin={goToStorylinePin}
          />
        </SheetContent>
      </Sheet>
    </>
  );
});
