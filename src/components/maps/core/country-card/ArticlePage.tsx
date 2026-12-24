"use client";

import { useState } from "react";
import { api, type RouterOutputs } from "~/trpc/react";
import { WikiLinkButton } from "~/components/maps/shared/WikiLinkButton";
import { focusRing } from "~/components/ui/button";
import { FacetList, FacetListSection, FacetRow } from "~/components/ui/facet-list";
import { WikiHtmlContent } from "~/components/wiki-os/reader/WikiLinkPreview";
import { toRouterPath } from "~/lib/base-path";
import { cn, sanitizeWikiContent } from "~/lib/utils";
import { iiwikiImageSrc } from "~/lib/wiki-os/sister-media";
import { isWikiOutage } from "~/lib/wiki-os/wiki-outage";
import { ImageLightbox } from "../components/ImageLightbox";
import { CardSection } from "./Facts";
import { PageState } from "./PageState";
import type { CardPageProps } from "./pages";

type Pictures = NonNullable<RouterOutputs["countries"]["getWikiPageImages"]>;
type Sections = NonNullable<RouterOutputs["countries"]["getWikiSectionPreviews"]>;

/** Each read asks a wiki, and articles change rarely. */
const WIKI = { staleTime: 24 * 60 * 60_000 };
/** Enough to know the nation by; more pushes the pictures and sections far out of view. */
const PARAGRAPHS_SHOWN = 2;
const PICTURES_SHOWN = 6;

const pictureName = (title: string) => title.replace(/^File:/, "").replace(/_/g, " ");

function PictureGrid({ pictures }: { pictures: Pictures }) {
  const [open, setOpen] = useState<Pictures[number] | null>(null);
  return (
    <>
      <div className="grid grid-cols-3 gap-2">
        {pictures.slice(0, PICTURES_SHOWN).map((picture) => (
          <button
            key={picture.title}
            type="button"
            onClick={() => setOpen(picture)}
            className={cn("rounded-control bg-fill-3 h-20 overflow-hidden", focusRing)}
          >
            <img
              src={iiwikiImageSrc(picture.thumbUrl)}
              alt={pictureName(picture.title)}
              className="size-full object-cover"
              loading="lazy"
            />
          </button>
        ))}
      </div>
      {open && (
        <ImageLightbox
          src={iiwikiImageSrc(open.url)}
          alt={pictureName(open.title)}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  );
}

function SectionList({ sections, wikiUrl }: { sections: Sections; wikiUrl: string }) {
  return (
    // Every link here is to the article whose lead is above: no hover preview of it
    <FacetList className="no-wiki-tooltip">
      <FacetListSection aria-label="Sections">
        {sections.map(({ anchor, line, number, preview }) => (
          <FacetRow
            key={number}
            href={toRouterPath(`${wikiUrl}#${anchor}`)}
            title={line}
            subtitle={preview && <span className="line-clamp-2">{preview}</span>}
          />
        ))}
      </FacetListSection>
    </FacetList>
  );
}

/** The Article page: the lead of the nation's wiki article, its pictures and its sections. */
export function ArticlePage({ nation: { countryId, displayName } }: CardPageProps) {
  const input = { countryName: displayName, countryId };
  const intro = api.countries.getWikiRichIntro.useQuery(input, WIKI);
  const sections = api.countries.getWikiSectionPreviews.useQuery(input, WIKI);
  const pictures = api.countries.getWikiPageImages.useQuery(input, WIKI);
  const article = intro.data;
  const topSections = sections.data?.filter(({ level }) => level === 2) ?? [];
  const retryAll = () => {
    for (const query of [intro, sections, pictures]) if (query.isError) void query.refetch();
  };

  return (
    <PageState
      loading={intro.isPending}
      error={intro.isError}
      subject="the article"
      // An outage names its wiki; any other failure's words are not for the reader
      message={isWikiOutage(intro.error) ? intro.error?.message : undefined}
      onRetry={retryAll}
    >
      {article ? (
        <div className="space-y-5">
          {/* A stub has an article but no lead */}
          {article.paragraphs.length > 0 && (
            <div className="text-label space-y-3 text-[0.96875rem] leading-[1.65]">
              {article.paragraphs.slice(0, PARAGRAPHS_SHOWN).map((paragraph) => (
                <WikiHtmlContent
                  key={paragraph}
                  as="p"
                  redLinks="text"
                  html={sanitizeWikiContent(paragraph)}
                />
              ))}
            </div>
          )}
          <WikiLinkButton url={article.wikiUrl} size="lg" className="no-wiki-tooltip w-full">
            Read the article
          </WikiLinkButton>
          {(pictures.isPending || pictures.isError || (pictures.data?.length ?? 0) > 0) && (
            <CardSection title="Pictures">
              <PageState
                loading={pictures.isPending}
                error={pictures.isError}
                subject="the pictures"
                onRetry={() => void pictures.refetch()}
              >
                {pictures.data && <PictureGrid pictures={pictures.data} />}
              </PageState>
            </CardSection>
          )}
          {(sections.isPending || sections.isError || topSections.length > 0) && (
            <CardSection title="Sections">
              <PageState
                loading={sections.isPending}
                error={sections.isError}
                subject="the sections"
                onRetry={() => void sections.refetch()}
              >
                <SectionList sections={topSections} wikiUrl={article.wikiUrl} />
              </PageState>
            </CardSection>
          )}
        </div>
      ) : (
        <p className="text-body text-label-secondary">No wiki article for this nation yet.</p>
      )}
    </PageState>
  );
}
