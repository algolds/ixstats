/**
 * overlay-registry.ts — Declarative catalog of every map overlay (Phase F).
 *
 * One entry per overlay. The map container (visibility/fetch/toggle), the controls
 * panel (toggle UI grouped by category), and the renderer (IxWorldMap render loop)
 * all read from this single source of truth, so adding a data-driven overlay is a
 * ~30-line registry entry instead of edits across four files.
 *
 * Behavior parity: the 5 pre-existing overlays (wealth, population, crises,
 * diplomacy, transport) plus the feature toggles (cities, pois, subdivisions,
 * storyPins, mapLabels) are registered here with their original ids, labels,
 * defaults, and data so the map keeps working identically.
 *
 * See `docs/systems/map-overlay-framework.md`.
 */

import { lazy } from "react";
import {
  City as Building2,
  MapPin,
  Map as LandPlot,
  OpenBook as BookOpen,
  Label as Tag,
  StatUp as TrendingUp,
  Group as Users,
  Network,
  WarningTriangle as AlertTriangle,
  DeliveryTruck as Truck,
  Activity,
  Dashboard as Gauge,
  Heart,
  ScaleFrameEnlarge as Scale,
  FireFlame as Flame,
} from "iconoir-react";
import type { FeatureCollection } from "geojson";
import { COLOR_SCALES, type ColorScale } from "./choropleth-scales";
import type {
  OverlayLegend,
  OverlayPluginDefinition,
  OverlayRenderCtx,
  OverlayRow,
} from "./overlay-types";

// Lazy overlay components (mirrors the original IxWorldMap lazy imports so the
// render path keeps the same chunking / Suspense behavior).
const ChoroplethOverlay = lazy(() =>
  import("~/components/maps/overlays/ChoroplethOverlay").then((m) => ({
    default: m.ChoroplethOverlay,
  }))
);
const RiskHeatmapOverlay = lazy(() =>
  import("~/components/maps/overlays/RiskHeatmapOverlay").then((m) => ({
    default: m.RiskHeatmapOverlay,
  }))
);
const GeopoliticalOverlay = lazy(() =>
  import("~/components/maps/overlays/GeopoliticalOverlay").then((m) => ({
    default: m.GeopoliticalOverlay,
  }))
);
const TransportOverlay = lazy(() =>
  import("~/components/maps/overlays/TransportOverlay").then((m) => ({
    default: m.TransportOverlay,
  }))
);

/** The legend of a fill overlay, read from the ramp the map paints with: labels at its start, middle and end. */
function scaleLegend(
  scale: ColorScale,
  title: string,
  [low, mid, high]: [string, string, string]
): OverlayLegend {
  const labels: Record<number, string> = { 0: low, 0.5: mid, 1: high };
  return {
    type: "gradient",
    title,
    stops: COLOR_SCALES[scale].map(([at, color]) => ({ color, label: labels[at] ?? "" })),
  };
}

const WEALTH_LEGEND = scaleLegend("wealth", "GDP per capita", ["Low", "Mid", "High"]);

const POPULATION_LEGEND = scaleLegend("population", "Population density", [
  "Sparse",
  "Mid",
  "Dense",
]);

const CRISES_LEGEND: OverlayLegend = {
  type: "gradient",
  title: "Crisis risk",
  stops: [
    { color: "#22c55e", label: "Low" },
    { color: "#facc15", label: "Moderate" },
    { color: "#f97316", label: "Elevated" },
    { color: "#dc2626", label: "High" },
  ],
};

const DIPLOMACY_LEGEND: OverlayLegend = {
  type: "line-legend",
  title: "Diplomatic relations",
  lines: [
    { color: "#22c55e", style: "solid", label: "Friendly" },
    { color: "#f59e0b", style: "dashed", label: "Neutral" },
    { color: "#ef4444", style: "solid", label: "Hostile" },
  ],
};

const TRANSPORT_LEGEND: OverlayLegend = {
  type: "line-legend",
  title: "Transport network",
  lines: [
    { color: "#374151", style: "solid", label: "Rail" },
    { color: "#f97316", style: "solid", label: "Highway" },
    { color: "#92400e", style: "dashed", label: "Road" },
    { color: "#3b82f6", style: "dashed", label: "Shipping" },
  ],
};

// New overlays reuse the choropleth fill renderer with their own legend titles.
const ECONOMIC_TIER_LEGEND = scaleLegend("wealth", "Economic tier by GDP per capita", [
  "Low",
  "Mid",
  "High",
]);

const VITALITY_LEGEND = scaleLegend("wealth", "Economic vitality", ["Low", "Mid", "High"]);

const HEALTH_LEGEND = scaleLegend("neutral", "National health index", ["Low", "Mid", "High"]);

// The server ranks surplus low and deficit high, so the ramp runs from surplus to deficit.
const TRADE_BALANCE_LEGEND = scaleLegend("neutral", "Trade balance, surplus to deficit", [
  "Surplus",
  "Mid",
  "Deficit",
]);

const CANON_DENSITY_LEGEND = scaleLegend("canon", "Canon density", [
  "Quiet",
  "Active",
  "Story-dense",
]);

// Bridge the unified render context to each component's concrete prop shape so
// IxWorldMap can render every overlay from one loop without rewriting components.

/** ChoroplethOverlay-style fill: data is country rows (+ optional metadata). */
function choroplethRenderProps(colorScale: ColorScale, layerId: string) {
  return ({ map, data, visible }: OverlayRenderCtx) => {
    if (!data) return null;
    const d = data as { rows: OverlayRow[]; metadata?: { minVal: number; maxVal: number } };
    return {
      map,
      rows: d.rows,
      visible,
      layerId,
      colorScale,
      metadata: d.metadata,
    };
  };
}

const OVERLAY_REGISTRY: Record<string, OverlayPluginDefinition> = {
  // Feature overlays (managed by IxWorldMap's own layers; default-on)
  // No component/fetcher: their visibility is driven by IxWorldMap's overlay
  // visibility effect. Registered so the controls panel is fully data-driven.
  cities: {
    id: "cities",
    label: "Cities",
    category: "feature",
    icon: Building2,
    defaultVisible: true,
  },
  pois: {
    id: "pois",
    label: "Points of interest",
    category: "feature",
    icon: MapPin,
    defaultVisible: true,
  },
  subdivisions: {
    id: "subdivisions",
    label: "Regions",
    category: "feature",
    icon: LandPlot,
    defaultVisible: true,
  },
  storyPins: {
    id: "storyPins",
    label: "Story pins",
    category: "feature",
    icon: BookOpen,
    defaultVisible: true,
  },
  mapLabels: {
    id: "mapLabels",
    label: "Map labels",
    category: "feature",
    icon: Tag,
    defaultVisible: true,
  },

  // Fill overlays (recolor fill-political; mutually exclusive)
  wealth: {
    id: "wealth",
    label: "Wealth map",
    category: "fill",
    icon: TrendingUp,
    defaultVisible: false,
    component: ChoroplethOverlay,
    renderProps: choroplethRenderProps("wealth", "wealth"),
    legend: WEALTH_LEGEND,
  },
  population: {
    id: "population",
    label: "Population density",
    category: "fill",
    icon: Users,
    defaultVisible: false,
    component: ChoroplethOverlay,
    renderProps: choroplethRenderProps("population", "population"),
    legend: POPULATION_LEGEND,
  },
  crises: {
    id: "crises",
    label: "Crisis hotspots",
    category: "fill",
    icon: AlertTriangle,
    defaultVisible: false,
    component: RiskHeatmapOverlay,
    renderProps: ({ map, data, visible }: OverlayRenderCtx) => {
      if (!data) return null;
      const d = data as {
        rows: OverlayRow[];
        crisisEvents: FeatureCollection;
      };
      return {
        map,
        riskRows: d.rows,
        crisisEvents: d.crisisEvents,
        visible,
      };
    },
    legend: CRISES_LEGEND,
  },

  // Analytics overlays (independent layers; combinable; default-off)
  diplomacy: {
    id: "diplomacy",
    label: "Diplomatic network",
    category: "analytics",
    icon: Network,
    defaultVisible: false,
    component: GeopoliticalOverlay,
    renderProps: ({ map, data, visible }: OverlayRenderCtx) => {
      if (!data) return null;
      const d = data as {
        relations: FeatureCollection;
        conflicts: FeatureCollection;
      };
      return {
        map,
        relations: d.relations,
        conflicts: d.conflicts,
        visible,
      };
    },
    legend: DIPLOMACY_LEGEND,
  },
  transport: {
    id: "transport",
    label: "Transport routes",
    category: "analytics",
    icon: Truck,
    defaultVisible: false,
    component: TransportOverlay,
    renderProps: ({ map, data, visible, onRouteClick }: OverlayRenderCtx) => {
      if (!data) return null;
      return {
        map,
        routeData: data as FeatureCollection,
        visible,
        onRouteClick: onRouteClick ? (id: string) => onRouteClick(id) : undefined,
      };
    },
    legend: TRANSPORT_LEGEND,
  },

  // NEW overlays — prove the ~30-line registry path (reuse ChoroplethOverlay)
  economicTier: {
    id: "economicTier",
    label: "Economic tier",
    category: "fill",
    icon: Activity,
    defaultVisible: false,
    component: ChoroplethOverlay,
    renderProps: choroplethRenderProps("wealth", "economicTier"),
    legend: ECONOMIC_TIER_LEGEND,
  },
  vitality: {
    id: "vitality",
    label: "Economic vitality",
    category: "fill",
    icon: Gauge,
    defaultVisible: false,
    component: ChoroplethOverlay,
    renderProps: choroplethRenderProps("wealth", "vitality"),
    legend: VITALITY_LEGEND,
  },
  health: {
    id: "health",
    label: "Health map",
    category: "fill",
    icon: Heart,
    defaultVisible: false,
    component: ChoroplethOverlay,
    renderProps: choroplethRenderProps("neutral", "health"),
    legend: HEALTH_LEGEND,
  },
  tradeBalance: {
    id: "tradeBalance",
    label: "Trade balance",
    category: "fill",
    icon: Scale,
    defaultVisible: false,
    component: ChoroplethOverlay,
    renderProps: choroplethRenderProps("neutral", "tradeBalance"),
    legend: TRADE_BALANCE_LEGEND,
  },
  canonDensity: {
    id: "canonDensity",
    label: "Canon density",
    category: "fill",
    icon: Flame,
    defaultVisible: false,
    component: ChoroplethOverlay,
    renderProps: choroplethRenderProps("canon", "canonDensity"),
    legend: CANON_DENSITY_LEGEND,
  },
};

/** Ordered list view of the registry (insertion order = display order). */
export const OVERLAY_LIST: OverlayPluginDefinition[] = Object.values(OVERLAY_REGISTRY);

/** Build the default visibility map from `defaultVisible` flags. */
export function buildDefaultVisibility(): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const def of OVERLAY_LIST) {
    out[def.id] = !!def.defaultVisible;
  }
  return out;
}

/** Toggle an overlay, enforcing category-based mutual exclusivity for "fill". */
export function applyOverlayToggle(
  prev: Record<string, boolean>,
  id: string
): Record<string, boolean> {
  const def = OVERLAY_REGISTRY[id];
  const next: Record<string, boolean> = { ...prev, [id]: !prev[id] };
  if (next[id] && def?.category === "fill") {
    for (const o of OVERLAY_LIST) {
      if (o.id !== id && o.category === "fill") next[o.id] = false;
    }
  }
  return next;
}

/** Overlays grouped by category, preserving registry order. */
export function overlaysByCategory(): Record<string, OverlayPluginDefinition[]> {
  const groups: Record<string, OverlayPluginDefinition[]> = {
    feature: [],
    fill: [],
    analytics: [],
  };
  for (const def of OVERLAY_LIST) {
    (groups[def.category] ??= []).push(def);
  }
  return groups;
}
