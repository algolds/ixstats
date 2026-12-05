/**
 * @jest-environment jsdom
 */
import React from "react";
import { render, screen } from "@testing-library/react";
import type { Map as MapLibreMap } from "maplibre-gl";
import type { Polygon } from "geojson";
import { mergeGeometries, removeVertex } from "~/lib/maps/border-editor";
import { pickOverlayFeature } from "~/components/maps/core/utils/world-map-hit-testing";
import { useSharedWorldLayerSync } from "~/components/maps/editor/hooks/useSharedWorldLayerSync";
import { DraftPreviewDialog } from "~/components/maps/editor/drafts/DraftPreviewDialog";
import type { LayerStateRecord } from "~/components/maps/editor/types/editor-state";

jest.mock("~/hooks/useNotify", () => ({
  useNotify: () => ({ success: jest.fn(), error: jest.fn(), info: jest.fn() }),
}));

jest.mock("~/lib/base-path", () => ({
  withBasePath: (p: string) => `/projects/ixstates${p}`,
}));

jest.mock("~/trpc/react", () => ({
  api: {
    geoEditor: {
      updateDraftPreview: {
        useMutation: () => ({ mutate: jest.fn(), isPending: false }),
      },
    },
  },
}));

const rect = (x0: number, y0: number, x1: number, y1: number): Polygon => ({
  type: "Polygon",
  coordinates: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]],
});

describe("Batch B border geometry fixes (#5)", () => {
  it("removeVertex preserves ring closure when removing vertex 0, middle, or closing duplicate", () => {
    const quad = rect(0, 0, 10, 10);

    const dropFirst = removeVertex(quad, { ringIndex: 0, vertexIndex: 0, coord: [0, 0] }) as Polygon;
    expect(dropFirst.coordinates[0]).toEqual([
      [10, 0],
      [10, 10],
      [0, 10],
      [10, 0],
    ]);

    const dropMid = removeVertex(quad, { ringIndex: 0, vertexIndex: 2, coord: [10, 10] }) as Polygon;
    expect(dropMid.coordinates[0]).toEqual([
      [0, 0],
      [10, 0],
      [0, 10],
      [0, 0],
    ]);

    const dropClosing = removeVertex(quad, { ringIndex: 0, vertexIndex: 4, coord: [0, 0] }) as Polygon;
    expect(dropClosing.coordinates[0]).toEqual([
      [10, 0],
      [10, 10],
      [0, 10],
      [10, 0],
    ]);

    const tri: Polygon = {
      type: "Polygon",
      coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]],
    };
    expect(removeVertex(tri, { ringIndex: 0, vertexIndex: 0, coord: [0, 0] })).toBeNull();

    // Negative / out-of-range vertex indices leave geometry unchanged rather than deleting vertex 0
    expect(removeVertex(quad, { ringIndex: 0, vertexIndex: -1, coord: [0, 0] })).toEqual(quad);
    expect(removeVertex(quad, { ringIndex: 0, vertexIndex: 99, coord: [0, 0] })).toEqual(quad);
  });

  it("mergeGeometries dissolves the shared border of adjacent polygons into a single Polygon", () => {
    const west = rect(0, 0, 5, 5);
    const east = rect(5, 0, 10, 5);
    const merged = mergeGeometries(west, east);
    expect(merged.type).toBe("Polygon");

    const far = rect(20, 0, 25, 5);
    const disjoint = mergeGeometries(west, far);
    expect(disjoint.type).toBe("MultiPolygon");
    expect(disjoint.coordinates).toHaveLength(2);
  });
});

describe("Batch B world-map-hit-testing city tiers (#6)", () => {
  it("recognizes major, medium, and minor city circle layers", () => {
    const layers = new Set([
      "overlay-cities-major-circle",
      "overlay-cities-medium-circle",
      "overlay-cities-minor-circle",
    ]);
    const fakeMap = {
      getLayer: (id: string) => (layers.has(id) ? { id } : undefined),
      queryRenderedFeatures: (_pt: unknown, opts: { layers: string[] }) => {
        expect(opts.layers).toEqual(
          expect.arrayContaining([
            "overlay-cities-major-circle",
            "overlay-cities-medium-circle",
            "overlay-cities-minor-circle",
          ])
        );
        return [
          {
            layer: { id: "overlay-cities-medium-circle" },
            geometry: { type: "Point", coordinates: [12, 34] },
            properties: {
              id: "city_42",
              name: "Port Sol",
              countryId: "c1",
              countryName: "Solaria",
              cityType: "town",
              population: 25000,
            },
          },
        ];
      },
    } as unknown as MapLibreMap;

    const picked = pickOverlayFeature(fakeMap, { x: 10, y: 10 } as never);
    expect(picked).toMatchObject({
      id: "city_42",
      featureType: "city",
      name: "Port Sol",
      cityType: "town",
      population: 25000,
    });
  });
});

describe("Batch B useSharedWorldLayerSync snapshot & restore (#7)", () => {
  function SyncHarness({
    map,
    layerStates,
  }: {
    map: MapLibreMap | null;
    layerStates: Record<string, LayerStateRecord>;
  }) {
    useSharedWorldLayerSync(map, layerStates);
    return null;
  }

  it("snapshots original expressions and visibility, avoids styledata loops, and restores exactly on unmount", () => {
    const origExpr = ["interpolate", ["linear"], ["zoom"], 3, 0.2, 8, 0.6];
    const layoutProps = new Map<string, unknown>([
      ["stroke-political", "visible"],
      ["sovereignty-border", "none"],
    ]);
    const paintProps = new Map<string, unknown>([
      ["stroke-political:line-opacity", origExpr],
      ["sovereignty-border:line-opacity", 0.7],
    ]);
    const listeners = new Map<string, Set<() => void>>();

    const setLayoutProperty = jest.fn((id: string, _prop: string, val: unknown) => {
      layoutProps.set(id, val);
    });
    const setPaintProperty = jest.fn((id: string, prop: string, val: unknown) => {
      paintProps.set(`${id}:${prop}`, val);
    });
    const on = jest.fn((ev: string, fn: () => void) => {
      const set = listeners.get(ev) ?? new Set();
      set.add(fn);
      listeners.set(ev, set);
    });
    const off = jest.fn((ev: string, fn: () => void) => {
      listeners.get(ev)?.delete(fn);
    });

    const fakeMap = {
      getLayer: (id: string) => (layoutProps.has(id) ? { id } : undefined),
      getLayoutProperty: (id: string) => layoutProps.get(id),
      getPaintProperty: (id: string, prop: string) => paintProps.get(`${id}:${prop}`),
      setLayoutProperty,
      setPaintProperty,
      on,
      off,
    } as unknown as MapLibreMap;

    // Default visible + opacity 1 does not mutate visible layers, while turning on a viewer-hidden layer makes it visible
    const { rerender, unmount } = render(
      <SyncHarness map={fakeMap} layerStates={{ border: { visible: true, opacity: 1, locked: false } }} />
    );
    expect(layoutProps.get("stroke-political")).toBe("visible");
    expect(layoutProps.get("sovereignty-border")).toBe("visible");
    expect(setPaintProperty).not.toHaveBeenCalled();
    expect(on).toHaveBeenCalledWith("style.load", expect.any(Function));
    expect(on).not.toHaveBeenCalledWith("styledata", expect.any(Function));

    // Hide & dim border layer
    rerender(
      <SyncHarness map={fakeMap} layerStates={{ border: { visible: false, opacity: 0.5, locked: false } }} />
    );
    expect(layoutProps.get("stroke-political")).toBe("none");
    expect(layoutProps.get("sovereignty-border")).toBe("none");
    expect(paintProps.get("stroke-political:line-opacity")).toBeCloseTo(0.4);

    // Toggling back ON explicitly sets both layers visible while in the editor
    rerender(
      <SyncHarness map={fakeMap} layerStates={{ border: { visible: true, opacity: 1, locked: false } }} />
    );
    expect(layoutProps.get("stroke-political")).toBe("visible");
    expect(layoutProps.get("sovereignty-border")).toBe("visible");
    expect(paintProps.get("stroke-political:line-opacity")).toEqual(origExpr);

    // Unmount restores original expression and original "none" visibility on sovereignty-border
    unmount();
    expect(layoutProps.get("stroke-political")).toBe("visible");
    expect(layoutProps.get("sovereignty-border")).toBe("none");
    expect(paintProps.get("stroke-political:line-opacity")).toEqual(origExpr);
  });
});

describe("Batch B DraftPreviewDialog basePath (#9)", () => {
  it("prefixes preview URLs with withBasePath", () => {
    render(
      <DraftPreviewDialog
        open
        onOpenChange={jest.fn()}
        realm="eurth"
        draft={{
          id: "d1",
          name: "East Expansion",
          draftSlug: "draft-eurth-abc",
          previewScope: "realm",
          previewToken: "tok123",
          previewUserIds: [],
        }}
      />
    );
    const urlInput = screen.getByLabelText("Preview URL") as HTMLInputElement;
    expect(urlInput.value).toContain("/projects/ixstates/maps?realm=draft-eurth-abc&preview=tok123");
  });
});
