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
  const { data: meta } = api.geoEditor.listMapStyles.useQuery({ realm: realmSlug });

  const effectiveRealm = realmSlug ?? meta?.realmSlug ?? "ixnay";
  const version = meta?.mapVersion;

  const pngUrl = withBasePath(
    buildNationMapRenderUrl(effectiveRealm, countryId, kind, { format: "png", version })
  );
  const svgUrl = withBasePath(
    buildNationMapRenderUrl(effectiveRealm, countryId, kind, { format: "svg", version })
  );
  const permanentUrl = buildNationMapRenderUrl(effectiveRealm, countryId, kind, { format: "png" });

  const copyPermanent = async () => {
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
          <Button variant="ghost" size="xs" onClick={() => void copyPermanent()}>
            <Copy className="size-3.5" aria-hidden />
            Wiki URL
          </Button>
          <Button asChild variant="ghost" size="xs">
            <a href={`${pngUrl}&download=1`} download>
              <Download className="size-3.5" aria-hidden />
              PNG
            </a>
          </Button>
          <Button asChild variant="ghost" size="xs">
            <a href={`${svgUrl}&download=1`} download>
              SVG
            </a>
          </Button>
        </div>
      </div>

      <div className="border-separator bg-surface-secondary overflow-hidden rounded-md border">
        <img
          src={pngUrl}
          alt={kind === "locator" ? "Automatic nation locator map" : "Automatic nation detail map"}
          className="block h-auto w-full object-contain"
          loading="lazy"
        />
      </div>
    </div>
  );
}
