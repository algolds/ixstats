"use client";

/**
 * World Map Page - Public standalone world map viewer.
 *
 * Full-screen interactive globe/map showing the IxEarth fictional world.
 * Features:
 * - Globe projection at low zoom, flat at high zoom
 * - Country click for info popup
 * - Layer toggles (political, climate, altitude, hydrology, ice)
 * - Deep linking via URL params:
 *   ?country=<countryId>  — auto-select by database ID; follows the nation picked on the map
 *   ?name=<countryName>   — auto-select by country name (wiki-friendly)
 *   ?lat=X&lng=Y&zoom=Z   — coordinate deep-link (&pitch=P&bearing=B for a tilted 3D camera)
 *   ?layer=climate         — show a specific layer on load
 *   ?layers=political,POIs — comma-separated initial layers
 *   ?embed=true            — chromeless mode for iframe embedding (no nav, no controls)
 *   ?controls=true         — force-show zoom/layer controls even in embed mode
 *   ?realm=<slug>          — show that realm's map (default: the viewer's active nation's realm, else Ixnay)
 *
 * When running on maps.ixwiki.com, renders full-screen (standalone mode).
 */

import { useEffect, useMemo, useState } from "react";
import nextDynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { MapContainer } from "~/components/maps/core/MapContainer";
import { useMapAddress } from "~/components/maps/core/hooks/useMapAddress";
import { usePageTitle } from "~/hooks/usePageTitle";
import { api } from "~/trpc/react";
import { isStandaloneClient } from "~/lib/system/standalone-detection";
import { setMapPreviewToken } from "~/lib/maps/editor/preview-token";
import { MAP_LAYER_TYPES, type MapLayerType } from "~/lib/maps/map-config";
import { pickRealmStyle } from "~/lib/maps/realm-map-styles";

const DraftPreviewBanner = nextDynamic(
  () =>
    import("~/components/maps/editor/drafts/DraftPreviewBanner").then((m) => m.DraftPreviewBanner),
  { ssr: false }
);

const VALID_MAP_LAYERS = new Set<string>(MAP_LAYER_TYPES);

function styleLayersToMapLayerTypes(layers: readonly string[]): MapLayerType[] {
  const mapped = new Set<MapLayerType>(["background"]);
  for (const key of layers) {
    if (key === "labels") mapped.add("country_labels");
    else if (VALID_MAP_LAYERS.has(key)) mapped.add(key as MapLayerType);
  }
  return [...mapped];
}

const isStandalone = isStandaloneClient();

export const dynamic = "force-dynamic";

export default function WorldMapPage() {
  const searchParams = useSearchParams();

  const isEmbed = searchParams.get("embed") === "true";

  usePageTitle({
    title: isEmbed ? "World Map" : isStandalone ? "IxWorld" : "World Map",
  });

  const countryIdParam = searchParams.get("country") || undefined;
  const countryNameParam = searchParams.get("name") || undefined;

  // If name param provided, resolve to countryId via tRPC
  const { data: resolvedCountry } = api.countries.getByNameWithAtomic.useQuery(
    { name: countryNameParam! },
    { enabled: !!countryNameParam && !countryIdParam }
  );

  const initialCountryId = countryIdParam || resolvedCountry?.id || undefined;

  // Memoised so the map container (and its memoised map) doesn't see a new array every render.
  const latParam = searchParams.get("lat");
  const lngParam = searchParams.get("lng");
  const zoomParam = searchParams.get("zoom");
  const initialZoom = useMemo(() => {
    if (!zoomParam) return undefined;
    const parsed = parseFloat(zoomParam);
    return Number.isFinite(parsed) ? Math.max(0, Math.min(22, parsed)) : undefined;
  }, [zoomParam]);
  const angle = (name: string) => {
    const value = parseFloat(searchParams.get(name) ?? "");
    return Number.isFinite(value) ? value : undefined;
  };
  const initialCenter = useMemo(() => {
    const lat = latParam ? parseFloat(latParam) : NaN;
    const lng = lngParam ? parseFloat(lngParam) : NaN;
    return !isNaN(lng) && !isNaN(lat) ? ([lng, lat] as [number, number]) : undefined;
  }, [latParam, lngParam]);

  const layerParam = searchParams.get("layer");
  const layersParam = searchParams.get("layers");
  const styleParam = searchParams.get("style") || undefined;

  const embedControls = searchParams.get("controls") === "true";

  const realm = searchParams.get("realm") || undefined;
  const onCountrySelect = useMapAddress(initialCountryId, realm);
  const previewToken = searchParams.get("preview") || undefined;
  // Seed the preview token synchronously before tRPC queries fire so initial draft-preview requests authenticate cleanly,
  // and clear it on unmount so preview tokens never leak across later non-preview map views.
  if (typeof window !== "undefined") {
    setMapPreviewToken(previewToken ?? null);
  }
  useEffect(() => {
    setMapPreviewToken(previewToken ?? null);
    return () => setMapPreviewToken(null);
  }, [previewToken]);
  const [mapInstance, setMapInstance] = useState<import("maplibre-gl").Map | null>(null);

  const { data: styleMeta } = api.geoEditor.listMapStyles.useQuery(
    { realm },
    {
      enabled: Boolean(styleParam) || (!layersParam && !layerParam),
      staleTime: 60_000,
      refetchOnWindowFocus: false,
    }
  );

  const activeStyle = useMemo(() => {
    if (!styleMeta) return null;
    if (!styleParam && !styleMeta.defaultStyleId) return null;
    return pickRealmStyle(styleMeta.styles, styleParam, styleMeta.defaultStyleId);
  }, [styleMeta, styleParam]);

  const initialLayers = useMemo<MapLayerType[] | undefined>(() => {
    if (layersParam) {
      const valid = layersParam
        .split(",")
        .map((s) => s.trim())
        .filter((s): s is MapLayerType => VALID_MAP_LAYERS.has(s));
      return valid.length > 0 ? ["background", ...valid] : undefined;
    }
    if (layerParam && VALID_MAP_LAYERS.has(layerParam)) {
      return ["background", "political", layerParam as MapLayerType];
    }
    if (!activeStyle) return undefined;
    return styleLayersToMapLayerTypes(activeStyle.layers);
  }, [layersParam, layerParam, activeStyle]);

  const isEditParam = searchParams.has("edit");

  // In embed mode: hide navigation, controls, use full viewport
  const containerClass = isEmbed ? "h-dvh w-dvw" : "h-dvh";

  return (
    <div className={`relative ${containerClass}`} data-maps-page>
      {previewToken && !isEditParam && (
        <DraftPreviewBanner realm={realm} previewToken={previewToken} map={mapInstance} />
      )}
      <MapContainer
        showControls={embedControls || !isEmbed}
        showTools={!isEmbed}
        showPopup={!isEmbed}
        showLoading={!isEmbed}
        initialCountryId={initialCountryId}
        initialCenter={initialCenter}
        initialZoom={initialZoom}
        initialPitch={angle("pitch")}
        initialBearing={angle("bearing")}
        initialLayers={initialLayers}
        activeStyle={activeStyle}
        realm={realm}
        hideEditButtons={!!previewToken}
        onMapReady={setMapInstance}
        onCountrySelect={isEmbed ? undefined : onCountrySelect}
      />
    </div>
  );
}
