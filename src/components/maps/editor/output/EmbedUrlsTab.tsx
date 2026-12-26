"use client";

import { useState } from "react";
import { Copy, OpenNewWindow } from "iconoir-react";
import { Button } from "~/components/ui/button";
import { SegmentedControl } from "~/components/ui/segmented-control";
import { ValueSelect } from "~/components/ui/value-select";
import { useNotify } from "~/hooks/useNotify";
import { withBasePath } from "~/lib/base-path";
import {
  buildNationMapRenderUrl,
  buildPermanentMapRenderUrl,
  type ExportTemplateId,
} from "~/lib/maps/export-templates";
import type { RealmMapStyle } from "~/lib/maps/realm-map-styles";

interface EmbedUrlsTabProps {
  realmSlug: string;
  styles: RealmMapStyle[];
  defaultStyleId: string;
  selectedNation?: { id: string; name: string } | null;
}

const EMBED_MODES = [
  { value: "interactive", label: "Interactive map" },
  { value: "static", label: "Static image" },
] as const;

const TEMPLATES: ReadonlyArray<readonly [ExportTemplateId, string]> = [
  ["wiki-banner", "Wiki banner"],
  ["poster", "Poster"],
  ["atlas-page", "Atlas page"],
];

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function CopyableSnippet({
  label,
  value,
  openHref,
  onCopy,
}: {
  label: string;
  value: string;
  openHref?: string;
  onCopy: (text: string, title: string) => void;
}) {
  return (
    <div className="border-separator bg-surface-secondary space-y-2 rounded-md border p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-footnote text-label font-medium">{label}</p>
        <div className="flex items-center gap-1">
          {openHref && (
            <Button asChild size="icon-sm" variant="ghost">
              <a
                href={openHref}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`Open ${label}`}
              >
                <OpenNewWindow className="size-3.5" aria-hidden />
              </a>
            </Button>
          )}
          <Button size="xs" variant="secondary" onClick={() => onCopy(value, `${label} copied`)}>
            <Copy className="size-3.5" aria-hidden />
            Copy
          </Button>
        </div>
      </div>
      <pre className="border-separator bg-surface text-caption-1 text-label-secondary overflow-x-auto rounded border px-2.5 py-2 font-mono">
        {value}
      </pre>
    </div>
  );
}

/**
 * Permanent always-current image URLs (classic ixwiki.com) and live WikiOS embed snippets
 * (interactive iframe and static server render), plus automatic nation locator/detail URLs.
 */
export function EmbedUrlsTab({
  realmSlug,
  styles,
  defaultStyleId,
  selectedNation,
}: EmbedUrlsTabProps) {
  const notify = useNotify();
  const [styleId, setStyleId] = useState(defaultStyleId);
  const [template, setTemplate] = useState<ExportTemplateId>("wiki-banner");
  const [embedMode, setEmbedMode] = useState<"interactive" | "static">("interactive");

  const origin = typeof window !== "undefined" ? window.location.origin : "";

  const permanentPath = withBasePath(
    buildPermanentMapRenderUrl({
      realm: realmSlug,
      style: styleId,
      template,
      format: "png",
    })
  );
  const permanentUrl = `${origin}${permanentPath}`;

  const wikiEmbedHtml =
    embedMode === "interactive"
      ? `<div class="wikios-realm-map-placeholder" data-realm="${escapeAttr(realmSlug)}" data-mode="interactive" data-style="${escapeAttr(styleId)}"></div>`
      : `<div class="wikios-realm-map-placeholder" data-realm="${escapeAttr(realmSlug)}" data-mode="static" data-style="${escapeAttr(styleId)}" data-template="${escapeAttr(template)}"></div>`;

  const copyText = (text: string, title: string) => {
    void navigator.clipboard
      ?.writeText(text)
      .then(() => notify.success(title))
      .catch(() => notify.error("Could not copy"));
  };

  const nationLocatorPath = selectedNation
    ? withBasePath(
        buildNationMapRenderUrl(realmSlug, selectedNation.id, "locator", { format: "png", style: styleId })
      )
    : null;
  const nationDetailPath = selectedNation
    ? withBasePath(
        buildNationMapRenderUrl(realmSlug, selectedNation.id, "detail", { format: "png", style: styleId })
      )
    : null;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="space-y-1">
          <span className="text-caption-1 text-label-secondary block">Map style</span>
          <ValueSelect
            value={styleId}
            onValueChange={setStyleId}
            options={styles.map((s) => [s.id, s.name] as const)}
          />
        </label>
        <label className="space-y-1">
          <span className="text-caption-1 text-label-secondary block">Image template</span>
          <ValueSelect
            value={template}
            onValueChange={(v) => setTemplate(v as ExportTemplateId)}
            options={TEMPLATES}
          />
        </label>
      </div>

      <CopyableSnippet
        label="Realm map image URL"
        value={permanentUrl}
        openHref={permanentPath}
        onCopy={copyText}
      />

      <div className="space-y-2">
        <SegmentedControl
          aria-label="WikiOS embed mode"
          size="sm"
          options={EMBED_MODES}
          value={embedMode}
          onValueChange={setEmbedMode}
        />
        <CopyableSnippet
          label="WikiOS embed code"
          value={wikiEmbedHtml}
          onCopy={copyText}
        />
      </div>

      {selectedNation && nationLocatorPath && nationDetailPath && (
        <div className="space-y-2">
          <CopyableSnippet
            label={`${selectedNation.name} locator map URL`}
            value={`${origin}${nationLocatorPath}`}
            openHref={nationLocatorPath}
            onCopy={copyText}
          />
          <CopyableSnippet
            label={`${selectedNation.name} detail map URL`}
            value={`${origin}${nationDetailPath}`}
            openHref={nationDetailPath}
            onCopy={copyText}
          />
        </div>
      )}
    </div>
  );
}
