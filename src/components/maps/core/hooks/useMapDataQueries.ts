import { useEffect, useMemo, useRef } from "react";
import { api } from "~/trpc/react";
import { useMapDataBatched } from "~/hooks/useMapDataBatched";
import { useRealmMapVersion } from "~/hooks/useRealmMapVersion";
import { tileSourceOf } from "~/lib/maps/decorative-tiles";
import type { MapLayerType } from "~/lib/maps/map-config";
import type { RouterOutputs } from "~/trpc/react";
import type { SelectedCountry, IxWorldMapRef } from "../IxWorldMap";

type ChoroplethMetric = "gdpPerCapita" | "population" | "vitality" | "health" | "tradeBalance";

const useChoropleth = (realm: string | undefined, metric: ChoroplethMetric, enabled?: boolean) =>
  api.geoCore.getRegionalChoropleth.useQuery(
    { metric, realm },
    { staleTime: 5 * 60_000, gcTime: 30 * 60_000, enabled: !!enabled }
  );

type CountryGeo = NonNullable<RouterOutputs["geoCore"]["getCountryGeometry"]>;

/** Select a country from its fetched geometry and centre it by its bounds (or centroid). */
function focusCountry(
  geo: CountryGeo,
  flyToNation: (lng: number, lat: number) => void,
  setSelectedCountry: (country: SelectedCountry | null) => void,
  onCountrySelect?: (country: SelectedCountry | null) => void
) {
  const country: SelectedCountry = {
    featureId: geo.featureId,
    displayName: geo.displayName,
    fillColor: "#e8e5da",
    centroidLng: geo.centroid?.lng ?? 0,
    centroidLat: geo.centroid?.lat ?? 0,
    countryId: geo.country?.id ?? null,
  };
  setSelectedCountry(country);
  onCountrySelect?.(country);

  const { bbox, centroid } = geo;
  if (bbox) flyToNation((bbox.minLng + bbox.maxLng) / 2, (bbox.minLat + bbox.maxLat) / 2);
  else if (centroid) flyToNation(centroid.lng, centroid.lat);
}

interface UseMapDataQueriesProps {
  /** Realm slug the map shows (`?realm=`); undefined = the viewer's realm */
  realm?: string;
  initialLayers?: MapLayerType[];
  currentZoom?: number;
  /** Load cities and subdivisions at any zoom (the card's State page lists them). */
  needsDetail: boolean;
  initialCountryId?: string;
  selectedCountryId?: string | null;
  overlayVisibility: Record<string, boolean>;
  mapEngineReady: boolean;
  setMapLoadTimeout: (timeout: boolean) => void;
  mapRef: React.RefObject<IxWorldMapRef | null>;
  flyToNation: (lng: number, lat: number) => void;
  setSelectedCountry: (country: SelectedCountry | null) => void;
  onCountrySelect?: (country: SelectedCountry | null) => void;
  selectedCountry: SelectedCountry | null;
}

export function useMapDataQueries({
  realm,
  initialLayers,
  currentZoom,
  needsDetail,
  initialCountryId,
  selectedCountryId,
  overlayVisibility,
  mapEngineReady,
  setMapLoadTimeout,
  mapRef,
  flyToNation,
  setSelectedCountry,
  onCountrySelect,
  selectedCountry,
}: UseMapDataQueriesProps) {
  const {
    mapLayers,
    toggleLayer,
    visibleLayers,
    isLoading,
    error,
    overlayFeatures: batchedOverlayFeatures,
    overlayLoad,
    capitalsGeoJson: batchedCapitalsGeoJson,
  } = useMapDataBatched(initialLayers, currentZoom, realm, needsDetail);
  // The realm and physical version the decorative vector tiles are fetched at (a physical map edit is a new URL)
  const tileSource = tileSourceOf(useRealmMapVersion(realm).mapVersion);

  const cacheOpts = { staleTime: 5 * 60_000, gcTime: 30 * 60_000 };
  const { data: storyPinsGeoJson } = api.geoFeatures.getAllStoryPins.useQuery(
    { realm },
    { ...cacheOpts, enabled: mapEngineReady && Boolean(overlayVisibility.storyPins) }
  );
  const { data: mapLabelsGeoJson } = api.geoFeatures.getAllMapLabels.useQuery(
    { realm },
    { ...cacheOpts, enabled: mapEngineReady }
  );
  const { data: topCountryNames } = api.countries.getTopCountriesByImportance.useQuery(
    { limit: 25, realm },
    { ...cacheOpts, enabled: mapEngineReady }
  );

  const { data: initialGeo, isLoading: isInitialGeoLoading } =
    api.geoCore.getCountryGeometry.useQuery(
      { countryId: initialCountryId! },
      {
        // Picking a nation puts it in the address, so it is already selected here
        enabled: !!initialCountryId && selectedCountry?.countryId !== initialCountryId,
        staleTime: 30 * 60_000,
      }
    );

  // A nation the address moves to later (Back, Forward) loads over the live map, not the loading screen
  const isPreloading = isLoading || (!mapEngineReady && !!initialCountryId && isInitialGeoLoading);

  useEffect(() => {
    if (isPreloading || mapEngineReady) return;

    const timer = setTimeout(() => setMapLoadTimeout(true), 8000);

    return () => clearTimeout(timer);
  }, [isPreloading, mapEngineReady, setMapLoadTimeout]);

  const overlayFeatures = useMemo(() => {
    if (!batchedOverlayFeatures) return undefined;
    return {
      ...batchedOverlayFeatures,
      storyPins: storyPinsGeoJson ?? undefined,
      mapLabels: mapLabelsGeoJson ?? undefined,
    };
  }, [batchedOverlayFeatures, storyPinsGeoJson, mapLabelsGeoJson]);

  const topCountrySet = useMemo(() => new Set(topCountryNames ?? []), [topCountryNames]);

  // The nation the address names is selected once per address: on load, and on Back or Forward. When the address
  // stops naming it (Back to before it was picked), it is deselected.
  const addressed = useRef<{ key: string; countryId: string } | null>(null);
  useEffect(() => {
    if (!initialCountryId) {
      const previous = addressed.current;
      addressed.current = null;
      if (previous && selectedCountry?.countryId === previous.countryId) {
        setSelectedCountry(null);
        onCountrySelect?.(null);
      }
      return;
    }
    const key = `${realm ?? "default"}:${initialCountryId}`;
    if (addressed.current?.key === key) return;
    if (selectedCountry?.countryId === initialCountryId) {
      addressed.current = { key, countryId: initialCountryId };
      return;
    }
    // The camera can only fly once the map is up
    if (!initialGeo || !mapEngineReady || !mapRef.current) return;
    addressed.current = { key, countryId: initialCountryId };
    focusCountry(initialGeo, flyToNation, setSelectedCountry, onCountrySelect);
  }, [
    realm,
    initialCountryId,
    initialGeo,
    mapEngineReady,
    selectedCountry,
    onCountrySelect,
    mapRef,
    flyToNation,
    setSelectedCountry,
  ]);

  const { data: selectedGeo } = api.geoCore.getCountryGeometry.useQuery(
    { countryId: selectedCountryId! },
    { enabled: !!selectedCountryId, staleTime: 30 * 60_000 }
  );

  useEffect(() => {
    if (selectedCountryId === null) {
      if (selectedCountry?.countryId) {
        setSelectedCountry(null);
        onCountrySelect?.(null);
      }
      return;
    }

    if (!selectedCountryId || !selectedGeo || !mapRef.current) return;
    if (selectedCountry?.countryId === selectedCountryId) return;

    focusCountry(selectedGeo, flyToNation, setSelectedCountry, onCountrySelect);
  }, [
    selectedCountryId,
    selectedGeo,
    onCountrySelect,
    selectedCountry,
    mapRef,
    flyToNation,
    setSelectedCountry,
  ]);

  const gdpPerCapita = useChoropleth(
    realm,
    "gdpPerCapita",
    Boolean(overlayVisibility.wealth || overlayVisibility.economicTier)
  );
  const population = useChoropleth(realm, "population", overlayVisibility.population);
  const vitality = useChoropleth(realm, "vitality", overlayVisibility.vitality);
  const health = useChoropleth(realm, "health", overlayVisibility.health);
  const tradeBalance = useChoropleth(realm, "tradeBalance", overlayVisibility.tradeBalance);
  const crises = api.geoCore.getCrisisRiskMap.useQuery(
    { realm },
    { ...cacheOpts, enabled: overlayVisibility.crises }
  );
  const diplomacy = api.geoCore.getGeopoliticalOverlay.useQuery(
    { realm },
    { ...cacheOpts, enabled: overlayVisibility.diplomacy }
  );
  const transport = api.transport.getAllRoutesGeoJSON.useQuery(
    { realm },
    { ...cacheOpts, enabled: overlayVisibility.transport }
  );
  const canonDensity = api.geoCore.getCanonDensity.useQuery(
    { realm },
    { ...cacheOpts, enabled: !!overlayVisibility.canonDensity }
  );

  const overlayQueries = {
    wealth: gdpPerCapita,
    economicTier: gdpPerCapita,
    population,
    vitality,
    health,
    tradeBalance,
    crises,
    diplomacy,
    transport,
    canonDensity,
  };
  // The overlays that could not load, each with its retry
  const overlayRetries: Record<string, () => void> = {};
  for (const [id, query] of Object.entries(overlayQueries)) {
    if (query.isError && !query.data) overlayRetries[id] = () => void query.refetch();
  }

  const overlayData = useMemo(
    () => ({
      wealth: overlayVisibility.wealth ? gdpPerCapita.data : undefined,
      economicTier: overlayVisibility.economicTier ? gdpPerCapita.data : undefined,
      population: population.data,
      crises: crises.data,
      diplomacy: diplomacy.data && {
        relations: diplomacy.data.relations,
        conflicts: diplomacy.data.conflicts,
      },
      transport: transport.data,
      vitality: vitality.data,
      health: health.data,
      tradeBalance: tradeBalance.data,
      canonDensity: canonDensity.data,
    }),
    [
      overlayVisibility.wealth,
      overlayVisibility.economicTier,
      gdpPerCapita.data,
      population.data,
      crises.data,
      diplomacy.data,
      transport.data,
      vitality.data,
      health.data,
      tradeBalance.data,
      canonDensity.data,
    ]
  );

  return {
    mapLayers,
    toggleLayer,
    visibleLayers,
    overlayFeatures,
    overlayLoad,
    capitalsGeoJson: batchedCapitalsGeoJson,
    topCountrySet,
    isPreloading,
    overlayData,
    overlayRetries,
    error,
    tileSource,
  };
}
