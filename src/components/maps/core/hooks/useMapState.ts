import { useEffect, useReducer, useRef, useState } from "react";
import { api } from "~/trpc/react";
import { useIsMobile } from "~/hooks/useIsMobile";
import { useNotify } from "~/hooks/useNotify";
import type {
  SelectedCountry,
  SelectedFeature,
  HoveredCountry,
  IxWorldMapRef,
  NeighborTarget,
  OverlayVisibility,
} from "../IxWorldMap";
import type { ProjectionMode } from "~/lib/maps/map-config";
import {
  cardReducer,
  EMPTY_CARD,
  territoryCountryId,
  visiblePage,
  type CardView,
} from "~/lib/maps/country-card-state";
import { freeAreaOffset } from "~/lib/maps/map-card-layout";
import { buildDefaultVisibility, applyOverlayToggle } from "~/lib/maps/overlay-registry";
import { toggleUnderTerritory } from "~/lib/maps/territory-overlays";

interface UseMapStateProps {
  realm?: string;
  userCountryId: string | null;
  /** False where no panel opens (embeds): nations centre in the whole map. */
  showPopup?: boolean;
  onCountrySelect?: (country: SelectedCountry | null) => void;
  mapRef: React.RefObject<IxWorldMapRef | null>;
  /**
   * Returns the loaded map layers at call time. A getter (backed by a ref in MapContainer)
   * because the layers are fetched after this hook runs; passing them by value handed the
   * pin tool and neighbour lookup an empty list.
   */
  getMapLayers: () => Array<{ type: string; data: any }>;
  isPinToolActive: boolean;
  pinPosition: any;
  dropPin: (lng: number, lat: number, layerDataMap: any) => void;
  clearPin: () => void;
  deactivatePinTool: () => void;
}

const DEFAULT_COUNTRY_FILL = "#e8e5da";

/** The zoom a nation is flown to at least. */
const NATION_ZOOM = 4;

const SEARCH_RESULT_ZOOM: Record<string, number> = {
  subdivision: 6,
  coordinates: 6,
};

type NationTarget = NeighborTarget & { fillColor?: string };
type Centre = Pick<SelectedCountry, "centroidLng" | "centroidLat">;

/** 0,0 stands for a nation whose place on the map isn't known. */
const isPlaced = ({ centroidLng, centroidLat }: Partial<Centre>) =>
  Boolean(centroidLng || centroidLat);

/** The target's centre, read from the loaded map when the target doesn't carry it. */
function centreOf(
  target: NationTarget,
  layers: ReturnType<UseMapStateProps["getMapLayers"]>
): Centre {
  if (isPlaced(target)) {
    return { centroidLng: target.centroidLng ?? 0, centroidLat: target.centroidLat ?? 0 };
  }
  const match = layers
    .find((l) => l.type === "political")
    ?.data?.features.find(
      (f: { properties?: Record<string, string | number | null> }) =>
        f.properties?._id === target.featureId ||
        (target.countryId && f.properties?._countryId === target.countryId) ||
        f.properties?._displayName === target.displayName
    );
  return {
    centroidLng: match?.properties?._centroidLng ?? 0,
    centroidLat: match?.properties?._centroidLat ?? 0,
  };
}

/**
 * The nation a target names. A nation can have several map features, and some callers know only its id, while
 * the card tells nations apart by feature: the open nation therefore keeps its feature and place, and takes what
 * the target knows better, so choosing it again isn't a move to a new nation.
 */
function resolveNation(
  target: NationTarget,
  centre: Centre,
  open: SelectedCountry | null
): SelectedCountry {
  const { countryId, displayName, fillColor = DEFAULT_COUNTRY_FILL } = target;
  const featureId = target.featureId || countryId || displayName;
  const isOpen =
    open?.featureId === featureId || (countryId !== null && open?.countryId === countryId);
  if (!open || !isOpen) return { featureId, displayName, countryId, fillColor, ...centre };
  return {
    ...open,
    displayName: displayName || open.displayName,
    countryId: open.countryId ?? countryId,
    fillColor: fillColor === DEFAULT_COUNTRY_FILL ? open.fillColor : fillColor,
    ...(isPlaced(open) ? {} : centre),
  };
}

/** Warm the query cache for a hovered country so its card opens instantly. */
function prefetchCountry(utils: ReturnType<typeof api.useUtils>, country: HoveredCountry) {
  const { displayName, countryId } = country;
  if (!displayName) return;
  void utils.countries.getWikiRichIntro.prefetch(
    { countryName: displayName, countryId: countryId ?? undefined },
    { staleTime: 24 * 60 * 60_000 }
  );
  if (!countryId) return;
  const opts = { staleTime: 10 * 60_000 };
  void utils.countries.getMapSummary.prefetch({ countryId }, opts);
  void utils.geoSovereignty.getCountrySovereignty.prefetch({ countryId }, opts);
}

export function useMapState({
  realm,
  userCountryId,
  showPopup = true,
  onCountrySelect,
  mapRef,
  getMapLayers,
  isPinToolActive,
  pinPosition,
  dropPin,
  clearPin,
  deactivatePinTool,
}: UseMapStateProps) {
  const notify = useNotify();
  const utils = api.useUtils();
  const isPhone = useIsMobile();
  const hoverDebounceRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    return () => {
      if (hoverDebounceRef.current) clearTimeout(hoverDebounceRef.current);
    };
  }, []);

  const [card, dispatchCard] = useReducer(cardReducer, EMPTY_CARD);
  const selectedCountry = card.view?.nation ?? null;
  const [selectedFeature, setSelectedFeature] = useState<SelectedFeature | null>(null);
  const [isMeasuring, setIsMeasuring] = useState(false);
  const [mapEngineReady, setMapEngineReady] = useState(false);
  // One load problem at a time: a WebGL failure outranks the load timeout and is never cleared by it
  const [loadProblem, setLoadProblem] = useState<
    { kind: "webgl"; message: string } | { kind: "timeout" } | null
  >(null);
  const webglError = loadProblem?.kind === "webgl" ? loadProblem.message : null;
  const mapLoadTimeout = loadProblem?.kind === "timeout";
  const setWebglError = (message: string) => setLoadProblem({ kind: "webgl", message });
  const setMapLoadTimeout = (timeout: boolean) =>
    setLoadProblem((prev) =>
      prev?.kind === "webgl" ? prev : timeout ? { kind: "timeout" } : null
    );

  const [geographyFilter, setGeographyFilter] = useState<{
    type: "continent" | "region";
    value: string;
  } | null>(null);
  const [projectionMode, setProjectionMode] = useState<ProjectionMode>("dynamic");
  const [isEditing, setIsEditing] = useState(false);
  const [isWorldEditing, setIsWorldEditing] = useState(false);
  const [selectedRouteId, setSelectedRouteId] = useState<string | null>(null);
  const [storyPinModalId, setStoryPinModalId] = useState<string | null>(null);
  const [editingCountryId, setEditingCountryId] = useState<string | null>(null);
  const [currentZoom, setCurrentZoom] = useState<number | undefined>(undefined);

  const [overlayVisibility, setOverlayVisibility] = useState<OverlayVisibility>(() =>
    buildDefaultVisibility()
  );

  const [labelsVisible, setLabelsVisible] = useState(true);
  const toggleLabels = () => setLabelsVisible((v) => !v);

  // "Hide all" toggles several layers before the next render, so each toggle starts from the last one's result
  const latestOverlays = useRef(overlayVisibility);
  const toggleOverlay = (key: string) => {
    const { vis, takesLayers } =
      territoryCountryId(card.view) === null
        ? { vis: applyOverlayToggle(latestOverlays.current, key), takesLayers: false }
        : toggleUnderTerritory(latestOverlays.current, key);
    latestOverlays.current = vis;
    setOverlayVisibility(vis);
    if (takesLayers) dispatchCard({ type: "takeLayers" });
  };

  useEffect(() => {
    const onWebglError = (e: Event) =>
      setWebglError((e as CustomEvent).detail?.error || "WebGL Error detected");
    const onContextLost = () =>
      setWebglError("WebGL context lost. Hardware acceleration might be disabled or overloaded.");

    window.addEventListener("webgl-error", onWebglError);
    window.addEventListener("webgl-context-lost", onContextLost);
    return () => {
      window.removeEventListener("webgl-error", onWebglError);
      window.removeEventListener("webgl-context-lost", onContextLost);
    };
  }, []);

  /** Centre a point in the area the card leaves free, zooming in to at least `minZoom` but never out. */
  const flyToAtLeast = (minZoom: number, lng: number, lat: number) => {
    const map = mapRef.current;
    if (!map || !isPlaced({ centroidLng: lng, centroidLat: lat })) return;
    const zoom = Math.max(map.getMap()?.getZoom() ?? 1.8, minZoom);
    map.flyTo(lng, lat, zoom, showPopup ? freeAreaOffset(isPhone) : undefined);
  };
  const flyToNation = (lng: number, lat: number) => flyToAtLeast(NATION_ZOOM, lng, lat);
  /** Goes to the nation just opened, unless Relations opens with it: that page moves the camera to its own group. */
  const flyToOpened = (next: CardView | null, lng: number, lat: number) => {
    const isNew = next?.nation.featureId !== selectedCountry?.featureId;
    if (!(next && isNew && visiblePage(next) === "relations")) flyToNation(lng, lat);
  };
  /** For a nation the address names, which has a record and so keeps the open page. */
  const flyToAddressed = (lng: number, lat: number) => {
    if (card.view?.page !== "relations") flyToNation(lng, lat);
  };
  /** A province or city chosen in the card: one step closer than its nation. */
  const flyToPlace = (lng: number, lat: number) => flyToAtLeast(NATION_ZOOM + 1, lng, lat);

  const openNation = (type: "select" | "visit", target: NationTarget) => {
    const centre = centreOf(target, getMapLayers());
    const nation = resolveNation(target, centre, selectedCountry);
    setSelectedRouteId(null);
    setSelectedFeature(null);
    setGeographyFilter(null);
    dispatchCard({ type, nation });
    onCountrySelect?.(nation);
    const next = cardReducer(card, { type, nation }).view;
    flyToOpened(next, centre.centroidLng, centre.centroidLat);
  };
  /** From outside the card (map, search, "go to my nation"): Back starts over. */
  const selectNation = (target: NationTarget) => openNation("select", target);
  /** From inside the card: Back returns to the nation before. */
  const visitNation = (target: NeighborTarget) => openNation("visit", target);

  const setSelectedCountry = (country: SelectedCountry | null) => {
    if (!country) {
      dispatchCard({ type: "close" });
      return;
    }
    const centre = centreOf(country, getMapLayers());
    dispatchCard({ type: "select", nation: resolveNation(country, centre, selectedCountry) });
  };

  const handleClosePanel = () => {
    dispatchCard({ type: "close" });
    onCountrySelect?.(null);
  };

  const goBack = () => {
    const previous = cardReducer(card, { type: "back" }).view;
    const nation = previous?.nation ?? null;
    dispatchCard({ type: "back" });
    if (nation?.featureId === selectedCountry?.featureId) return;
    onCountrySelect?.(nation);
    if (nation) flyToOpened(previous, nation.centroidLng, nation.centroidLat);
  };

  // A city, place or route covers the open card; closing its panel shows the card again
  const handleFeatureClick = (feature: SelectedFeature | null) => {
    if (isMeasuring || isPinToolActive) return;
    setSelectedFeature(feature);
    if (feature) {
      setSelectedRouteId(null);
      mapRef.current?.flyTo(feature.coordinates[0], feature.coordinates[1], 8);
    }
  };

  const handleRouteClick = (routeId: string | null) => {
    if (isMeasuring || isPinToolActive) return;
    setSelectedRouteId(routeId);
    if (routeId) setSelectedFeature(null);
  };

  const handleCountryClick = (country: SelectedCountry | null) => {
    if (isMeasuring || isPinToolActive) return;
    if (country) {
      selectNation(country);
      return;
    }
    setSelectedRouteId(null);
    setSelectedFeature(null);
    setGeographyFilter(null);
    handleClosePanel();
  };

  // Hover only warms the query cache. It deliberately does not store the hovered country in
  // React state: that re-rendered the whole map container (every panel and control) each
  // time the pointer crossed a border.
  const handleCountryHover = (country: HoveredCountry | null) => {
    if (hoverDebounceRef.current) {
      clearTimeout(hoverDebounceRef.current);
      hoverDebounceRef.current = undefined;
    }
    if (!country) return;
    hoverDebounceRef.current = setTimeout(() => prefetchCountry(utils, country), 200);
  };

  const handleMapClick = (lng: number, lat: number) => {
    if (!isPinToolActive) return;
    dropPin(lng, lat, Object.fromEntries(getMapLayers().map((l) => [l.type, l.data])));
  };

  const handleEditMap = () => {
    if (selectedCountry?.countryId) {
      setEditingCountryId(selectedCountry.countryId);
      setIsEditing(true);
    }
  };

  const handleExitEditor = () => {
    setIsEditing(false);
    setEditingCountryId(null);
  };

  const handleOpenMyEditor = () => {
    if (userCountryId) {
      setEditingCountryId(userCountryId);
      setIsEditing(true);
    } else {
      notify.info(
        "You need a country to edit the map",
        "Create or claim one from MyCountry first."
      );
    }
  };

  const handleOpenWorldEditor = () => {
    dispatchCard({ type: "close" });
    setSelectedFeature(null);
    setSelectedRouteId(null);
    setStoryPinModalId(null);
    setIsWorldEditing(true);
  };

  const handleEscapePress = () => {
    if (isPinToolActive && pinPosition) {
      clearPin();
    } else if (selectedRouteId) {
      setSelectedRouteId(null);
    } else if (isPinToolActive) {
      // The tool hides the card and the feature panel, so they stay as they are
      deactivatePinTool();
    } else if (selectedFeature) {
      setSelectedFeature(null);
    } else {
      goBack();
    }
  };

  // Reset selections & filters immediately on realm switch so open panels don't flash under the new realm.
  const [prevRealm, setPrevRealm] = useState(realm);
  if (prevRealm !== realm) {
    setPrevRealm(realm);
    dispatchCard({ type: "close" });
    setSelectedFeature(null);
    setSelectedRouteId(null);
    setStoryPinModalId(null);
    setGeographyFilter(null);
  }
  const notifiedRealmRef = useRef(realm);
  useEffect(() => {
    if (notifiedRealmRef.current === realm) return;
    notifiedRealmRef.current = realm;
    onCountrySelect?.(null);
  }, [realm, onCountrySelect]);

  const handleSearchResult = (result: {
    type: string;
    id: string;
    name: string;
    countryId: string | null;
    centroidLng: number;
    centroidLat: number;
  }) => {
    if (result.type === "country") {
      selectNation({ ...result, featureId: result.id, displayName: result.name });
      return;
    }
    const zoom = SEARCH_RESULT_ZOOM[result.type] ?? 8;
    mapRef.current?.flyTo(result.centroidLng, result.centroidLat, zoom);
    if (result.type !== "city" && result.type !== "poi") return;

    setSelectedRouteId(null);
    handleClosePanel();
    const polFeature = result.countryId
      ? getMapLayers()
          .find((l) => l.type === "political")
          ?.data?.features.find(
            (f: { properties?: { _countryId?: string; countryId?: string } }) =>
              (f.properties?._countryId ?? f.properties?.countryId) === result.countryId
          )
      : undefined;
    setSelectedFeature({
      id: result.id,
      name: result.name,
      featureType: result.type,
      countryName: polFeature?.properties?._displayName ?? "",
      countryId: result.countryId ?? "",
      countrySlug: polFeature?.properties?._countrySlug ?? "",
      coordinates: [result.centroidLng, result.centroidLat],
    });
  };

  return {
    card,
    dispatchCard,
    selectNation,
    visitNation,
    goBack,
    flyToNation: flyToAddressed,
    flyToPlace,
    selectedCountry,
    setSelectedCountry,
    selectedFeature,
    setSelectedFeature,
    isMeasuring,
    setIsMeasuring,
    mapEngineReady,
    setMapEngineReady,
    webglError,
    mapLoadTimeout,
    setMapLoadTimeout,
    geographyFilter,
    setGeographyFilter,
    projectionMode,
    setProjectionMode,
    isEditing,
    isWorldEditing,
    setIsWorldEditing,
    selectedRouteId,
    setSelectedRouteId,
    storyPinModalId,
    setStoryPinModalId,
    editingCountryId,
    currentZoom,
    setCurrentZoom,
    overlayVisibility,
    labelsVisible,
    toggleLabels,
    toggleOverlay,
    handleFeatureClick,
    handleRouteClick,
    handleCountryClick,
    handleCountryHover,
    handleMapClick,
    handleClosePanel,
    handleEditMap,
    handleExitEditor,
    handleOpenMyEditor,
    handleOpenWorldEditor,
    handleEscapePress,
    handleSearchResult,
  };
}
