"use client";

import type { Dispatch, SetStateAction } from "react";
import { OpenBook as BookOpen, MediaImage as ImageIcon } from "iconoir-react";
import { titleToWikiOSRoute } from "~/lib/wiki-os/transformers/url-compat";
import { sanitizeWikiContent } from "~/lib/utils";
import { WikiHtmlContent } from "~/components/wiki-os/reader/WikiLinkPreview";
import { Button } from "~/components/ui/button";
import { WikiAnchor, WikiLinkButton } from "~/components/maps/shared/WikiLinkButton";
import { iiwikiImageSrc } from "~/lib/wiki-os/sister-media";
import type { useCountryInfoPanelState } from "../hooks/useCountryInfoPanelState";

type PanelState = ReturnType<typeof useCountryInfoPanelState>;

interface CountryInfoTabProps {
  wikiRichIntro: PanelState["wikiRichIntro"];
  wikiSections: NonNullable<PanelState["wikiSections"]>;
  wikiImages: NonNullable<PanelState["wikiImages"]>;
  displayName: string;
  introExpanded: boolean;
  setIntroExpanded: Dispatch<SetStateAction<boolean>>;
  setLightboxSrc: (src: string | null) => void;
}

export function CountryInfoTab({
  wikiRichIntro,
  wikiSections,
  wikiImages,
  displayName,
  introExpanded,
  setIntroExpanded,
  setLightboxSrc,
}: CountryInfoTabProps) {
  return (
    <div className="space-y-3">
      {wikiRichIntro?.paragraphs && wikiRichIntro.paragraphs.length > 0 && (
        <div className="space-y-2">
          {wikiRichIntro.paragraphs.slice(0, introExpanded ? 5 : 2).map((p: string, i: number) => (
            <WikiHtmlContent
              redLinks="text"
              key={i}
              as="p"
              className="text-label-secondary text-footnote leading-relaxed"
              html={sanitizeWikiContent(p)}
            />
          ))}
          {wikiRichIntro.paragraphs.length > 2 && (
            <Button
              type="button"
              variant="link"
              size="sm"
              onClick={() => setIntroExpanded((v) => !v)}
              className="text-blue h-auto px-0"
            >
              {introExpanded ? "Show less" : "Read more..."}
            </Button>
          )}
        </div>
      )}

      {wikiSections.length > 0 && (
        <div>
          <h3 className="text-subhead text-label-secondary flex items-center gap-2">
            <BookOpen aria-hidden className="size-3.5" />
            Contents ({wikiSections.filter((s) => s.level === 2).length})
          </h3>
          <div className="mt-2 space-y-1">
            {wikiSections
              .filter((s) => s.level <= 3)
              .map((section, i) => {
                const key = `${section.anchor}-${i}`;
                const href = `${wikiRichIntro?.wikiUrl ?? titleToWikiOSRoute(displayName)}#${section.anchor}`;
                if (section.level !== 2) {
                  return (
                    <WikiAnchor
                      key={key}
                      href={href}
                      className="text-label-secondary text-footnote hover:text-blue block truncate pl-3 transition-colors"
                    >
                      {section.line}
                    </WikiAnchor>
                  );
                }
                return (
                  <div key={key} className="border-separator rounded-control-sm border p-2">
                    <WikiAnchor
                      href={href}
                      className="text-label text-caption hover:text-blue block transition-colors"
                    >
                      {section.line}
                    </WikiAnchor>
                    {"preview" in section && section.preview && (
                      <p className="text-label-secondary text-footnote mt-0.5 line-clamp-2 leading-snug">
                        {section.preview as string}
                      </p>
                    )}
                  </div>
                );
              })}
          </div>
        </div>
      )}

      {wikiImages && wikiImages.length > 0 && (
        <div>
          <h3 className="text-subhead text-label-secondary flex items-center gap-2">
            <ImageIcon aria-hidden className="size-3.5" />
            Media ({wikiImages.length})
          </h3>
          <div className="mt-2 flex gap-2 overflow-x-auto pb-1">
            {wikiImages.slice(0, 12).map((img, i) => (
              <button
                key={`${img.title}-${i}`}
                onClick={() => setLightboxSrc(iiwikiImageSrc(img.url))}
                className="border-separator rounded-control-sm shrink-0 overflow-hidden border transition-transform hover:scale-105"
              >
                <img
                  src={iiwikiImageSrc(img.thumbUrl)}
                  alt={img.title.replace(/^File:/, "").replace(/_/g, " ")}
                  className="h-16 w-auto object-cover"
                  loading="lazy"
                />
              </button>
            ))}
          </div>
        </div>
      )}

      {wikiRichIntro?.wikiUrl && (
        <WikiLinkButton
          url={wikiRichIntro.wikiUrl}
          externalIcon
          variant="outline"
          size="sm"
          className="w-full"
        >
          <BookOpen aria-hidden />
          Read full article on WikiOS
        </WikiLinkButton>
      )}

      {!wikiRichIntro && wikiSections.length === 0 && wikiImages.length === 0 && (
        <div className="text-label-secondary text-footnote py-8 text-center">
          No wiki article found for this country.
        </div>
      )}
    </div>
  );
}
