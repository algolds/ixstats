"use client";

import Link from "next/link";
import { OpenInWindow } from "iconoir-react";
import { ixstatesHref, ixstatesLinkHref } from "~/lib/system/wikios-standalone";
import {
  buildPermanentMapRenderUrl,
  type ExportTemplateId,
} from "~/lib/maps/export-templates";

export interface RealmMapEmbedProps {
  realm: string;
  mode: "interactive" | "static";
  style?: string;
  template?: ExportTemplateId;
  bbox?: [number, number, number, number] | null;
  title?: string;
  height?: number;
}

/**
 * Live WikiOS article map embed (Batch 4):
 * - `interactive`: embeds `/maps?realm=...&style=...&embed=true&controls=true` live.
 * - `static`: embeds the always-current permanent `/api/map-render/...` image URL.
 */
export function RealmMapEmbed({
  realm,
  mode,
  style,
  template = "wiki-banner",
  bbox,
  title,
  height = 380,
}: RealmMapEmbedProps) {
  const fullMapPath = `/maps?realm=${encodeURIComponent(realm)}${style ? `&style=${encodeURIComponent(style)}` : ""}`;
  const iframeSrc = ixstatesHref(`${fullMapPath}&embed=true&controls=true`);
  const staticSrc = ixstatesHref(
    buildPermanentMapRenderUrl({
      realm,
      style,
      template,
      format: "png",
      dpi: 150,
      bbox,
      title,
    })
  );

  return (
    <figure className="border-separator bg-surface-secondary my-4 overflow-hidden rounded-lg border">
      {mode === "interactive" ? (
        <iframe
          title={title ? `${title} · interactive map` : `${realm} interactive map`}
          src={iframeSrc}
          sandbox="allow-scripts allow-same-origin"
          referrerPolicy="same-origin"
          className="block w-full border-0"
          style={{ height: `${Math.max(220, Math.min(720, height))}px` }}
          loading="lazy"
        />
      ) : (
        <img
          src={staticSrc}
          alt={title || `${realm} map`}
          className="block h-auto w-full object-cover"
          loading="lazy"
        />
      )}
      <figcaption className="border-separator text-caption-1 text-label-secondary flex items-center justify-between gap-2 border-t px-3 py-2">
        <span className="truncate">{title || `${realm} · live map`}</span>
        <Link
          href={ixstatesLinkHref(fullMapPath)}
          className="text-tint inline-flex shrink-0 items-center gap-1 font-medium hover:underline"
        >
          Open map
          <OpenInWindow className="size-3.5" aria-hidden />
        </Link>
      </figcaption>
    </figure>
  );
}
