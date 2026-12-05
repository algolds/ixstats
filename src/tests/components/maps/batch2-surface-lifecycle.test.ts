import type { FeatureCollection } from "geojson";
import type { Map as MapLibreMap } from "maplibre-gl";
import {
  applyPoliticalBaseFill,
  colorPoliticalFill,
  POLITICAL_LAYER_ID,
  restorePoliticalFill,
} from "~/components/maps/overlays/political-fill";
import { computeCountryLabelFade } from "~/components/maps/core/utils/label-fade";
import { applyVectorTiles } from "~/lib/maps/decorative-tiles";
import { syncRasterLayers } from "~/components/maps/core/utils/realm-map-layers";

describe("Batch 2: political fill ownership & theme preservation", () => {
  it("preserves custom dark/style fill across choropleth activation and live-sync updates", () => {
    const paint = new Map<string, unknown>();
    paint.set(POLITICAL_LAYER_ID, ["coalesce", ["get", "_fillColor"], "#1e293b"]);

    const map = {
      getLayer: jest.fn((id: string) => (id === POLITICAL_LAYER_ID ? { id } : undefined)),
      getPaintProperty: jest.fn((id: string) => paint.get(id)),
      setPaintProperty: jest.fn((id: string, _prop: string, val: unknown) => {
        paint.set(id, val);
      }),
    } as unknown as MapLibreMap;

    // Activate choropleth
    expect(colorPoliticalFill(map, [["c1", "#ff0000"]])).toBe(true);
    const activeExpr = paint.get(POLITICAL_LAYER_ID);

    // Live-sync / style update while choropleth is active must NOT clobber the active overlay fill
    const updatedBase = ["coalesce", ["get", "_fillColor"], "#0f172a"] as const;
    applyPoliticalBaseFill(map, [...updatedBase] as never);
    expect(paint.get(POLITICAL_LAYER_ID)).toBe(activeExpr);

    // Turning off choropleth restores the updated dark/style base fill (never hardcoded #e8e5da)
    restorePoliticalFill(map);
    expect(paint.get(POLITICAL_LAYER_ID)).toEqual([...updatedBase]);
  });
});

describe("Batch 2: antimeridian label fade wrapping", () => {
  it("computes short angular distance across ±180°", () => {
    const base: FeatureCollection = {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: { _displayName: "Dateline Island" },
          geometry: { type: "Point", coordinates: [179, 0] },
        },
      ],
    };

    const result = computeCountryLabelFade(base, {
      center: { lng: -179, lat: 0 },
      zoom: 5,
      viewRadius: 10,
    });

    expect(result).not.toBeNull();
    expect(result!.features[0]!.properties?._distFade).toBe(1);

    // Also handles unbounded multi-world longitudes (e.g. center.lng = 720)
    const wrapped = computeCountryLabelFade(
      {
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            properties: { _displayName: "Prime Island" },
            geometry: { type: "Point", coordinates: [0, 0] },
          },
        ],
      },
      { center: { lng: 720, lat: 0 }, zoom: 5, viewRadius: 10 }
    );
    expect(wrapped).not.toBeNull();
    expect(wrapped!.features[0]!.properties?._distFade).toBe(1);
  });
});

describe("Batch 2: decorative tiles & raster layer ordering guards", () => {
  it("does not throw in applyVectorTiles when map.getStyle() is undefined", () => {
    const map = {
      getSource: jest.fn(() => undefined),
      getStyle: jest.fn(() => undefined),
      removeLayer: jest.fn(),
      removeSource: jest.fn(),
      addSource: jest.fn(),
      addLayer: jest.fn(),
    } as unknown as MapLibreMap;

    expect(() => applyVectorTiles(map, "rivers", "https://example.test/{z}/{x}/{y}")).not.toThrow();
  });

  it("skips redundant moveLayer when raster layer is already positioned right before anchor", () => {
    const moveLayer = jest.fn();
    const map = {
      getLayersOrder: jest.fn(() => ["ocean-background", "realm-raster-relief", "fill-background"]),
      getLayer: jest.fn((id: string) =>
        ["ocean-background", "realm-raster-relief", "fill-background"].includes(id)
          ? { id }
          : undefined
      ),
      getSource: jest.fn((id: string) =>
        id === "realm-raster-relief" ? { tiles: ["https://example.test/relief/{z}/{x}/{y}"] } : undefined
      ),
      addSource: jest.fn(),
      addLayer: jest.fn(),
      removeLayer: jest.fn(),
      removeSource: jest.fn(),
      moveLayer,
    } as unknown as MapLibreMap;

    syncRasterLayers(
      map,
      [{ id: "relief", label: "Relief", kind: "base", version: "v1", maxZoom: 5 }],
      () => "https://example.test/relief/{z}/{x}/{y}"
    );

    expect(moveLayer).not.toHaveBeenCalled();
  });
});
