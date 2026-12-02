"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { Map as MapLibreMap } from "maplibre-gl";
import { api } from "~/trpc/react";
import { setMapPreviewToken } from "~/lib/maps/editor/preview-token";
import { useMapCompareOverlay } from "../hooks/useMapCompareOverlay";
import { DraftStatusBar } from "./DraftStatusBar";

interface DraftPreviewBannerProps {
  realm: string | undefined;
  previewToken: string | undefined;
  map: MapLibreMap | null;
}

/**
 * Shown on `/maps?realm=<draftSlug>&preview=<token>` for read-only draft preview viewers.
 * Syncs the preview token for tRPC & `/api/map-layers` requests and offers a Compare-with-live toggle.
 */
export function DraftPreviewBanner({ realm, previewToken, map }: DraftPreviewBannerProps) {
  const router = useRouter();
  const [comparingLive, setComparingLive] = useState(false);

  // Sync immediately before child queries fire and clear on unmount
  setMapPreviewToken(previewToken ?? null);
  useEffect(() => {
    setMapPreviewToken(previewToken ?? null);
    return () => setMapPreviewToken(null);
  }, [previewToken]);

  const { data: context } = api.geoEditor.draftContext.useQuery(
    { realm },
    { enabled: !!realm && !!previewToken }
  );

  const { data: liveDiff } = api.geoEditor.compareDraftToLive.useQuery(
    { realm },
    { enabled: !!context && comparingLive }
  );

  useMapCompareOverlay({
    map,
    compareGeoJSON: comparingLive ? (liveDiff?.diff.overlayGeoJSON ?? null) : null,
  });

  if (!previewToken || !context) return null;

  return (
    <div className="pointer-events-none fixed inset-x-0 top-0 z-30">
      <DraftStatusBar
        draftName={context.name}
        sourceName={context.sourceName}
        canEdit={false}
        comparingLive={comparingLive}
        onToggleCompareLive={() => setComparingLive((v) => !v)}
        onOpenLive={() => router.push(`/maps?realm=${encodeURIComponent(context.sourceSlug)}`)}
      />
    </div>
  );
}
