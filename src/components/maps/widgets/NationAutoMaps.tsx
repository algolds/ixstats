"use client";

import { useState } from "react";
import { Copy, Download } from "iconoir-react";
import { Button } from "~/components/ui/button";
import { SegmentedControl } from "~/components/ui/segmented-control";
import { withBasePath } from "~/lib/base-path";
import { buildNationMapRenderUrl } from "~/lib/maps/export-templates";
import { useNotify } from "~/hooks/useNotify";
import { api } from "~/trpc/react";

interface NationAutoMapsProps {
  countryId: string;
  /** Optional realm slug; when omitted, resolved automatically from the viewer's realm / default. */
  realmSlug?: string;
}

const KINDS = [
  { value: "locator", label: "Locator map" },
  { value: "detail", label: "Detail map" },
] as const;

/**
 * Automatic locator and detail maps for a nation (Batch 4), rendered directly from the live map
 * and cache-busted automatically by `realm.mapVersion` whenever borders change.
 */
export function NationAutoMaps({ countryId, realmSlug }: NationAutoMapsProps) {
  const notify = useNotify();
  const [kind, setKind] = useState<"locator" | "detail">("locator");
  const { data: meta, isLoading } = api.geoEditor.listMapStyles.useQuery(
    realmSlug ? { realm: realmSlug } : { countryId }
  );

  const effectiveRealm = realmSlug ?? meta?.realmSlug;
  const version = meta?.mapVersion;

  const pngUrl = effectiveRealm
    ? withBasePath(buildNationMapRenderUrl(effectiveRealm, countryId, kind, { format: "png", version }))
    : null;
  const svgUrl = effectiveRealm
    ? withBasePath(buildNationMapRenderUrl(effectiveRealm, countryId, kind, { format: "svg", version }))
    : null;
  const permanentUrl = effectiveRealm
    ? withBasePath(buildNationMapRenderUrl(effectiveRealm, countryId, kind, { format: "png" }))
    : null;

  const copyPermanent = async () => {
    if (!permanentUrl) return;
    try {
      const full = typeof window !== "undefined" ? `${window.location.origin}${permanentUrl}` : permanentUrl;
      await navigator.clipboard.writeText(full);
      notify.success("Permanent map URL copied", "Always serves the latest border render.");
    } catch {
      notify.error("Could not copy URL");
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SegmentedControl
          aria-label="Automatic nation map view"
          size="sm"
          options={KINDS}
          value={kind}
          onValueChange={setKind}
        />
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="xs" disabled={!permanentUrl} onClick={() => void copyPermanent()}>
            <Copy className="size-3.5" aria-hidden />
            Wiki URL
          </Button>
          {pngUrl && (
            <Button asChild variant="ghost" size="xs">
              <a href={`${pngUrl}&download=1`} download>
                <Download className="size-3.5" aria-hidden />
                PNG
              </a>
            </Button>
          )}
          {svgUrl && (
            <Button asChild variant="ghost" size="xs">
              <a href={`${svgUrl}&download=1`} download>
                SVG
              </a>
            </Button>
          )}
        </div>
      </div>

      <div className="border-separator bg-surface-secondary overflow-hidden rounded-md border">
        {pngUrl ? (
          <img
            src={pngUrl}
            alt={kind === "locator" ? "Automatic nation locator map" : "Automatic nation detail map"}
            className="block h-auto w-full object-contain"
            loading="lazy"
          />
        ) : (
          <div
            aria-busy={isLoading}
            className="text-caption-1 text-label-tertiary flex h-44 items-center justify-center"
          >
            Loading nation map…
          </div>
        )}
      </div>
    </div>
  );
}
