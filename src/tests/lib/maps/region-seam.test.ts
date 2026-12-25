import type { PrismaClient } from "@prisma/client";
import type { MultiPolygon, Polygon, Position } from "geojson";
import { act, renderHook } from "@testing-library/react";
import { useSubdivisionVertexEdit } from "~/components/maps/editor/hooks/useSubdivisionVertexEdit";
import type { EditorFeature } from "~/hooks/useMapEditor";
import { polygonal } from "~/hooks/map-editor/history-coercion";
import { sketchArea } from "~/lib/maps/editor/drawing/sketch";
import {
  clipAndValidatePolygon,
  COUNTRY_BORDER_SQL,
  resetPostGISCache,
} from "~/lib/maps/geo-validation";
import { clipGeometryToBorder } from "~/lib/maps/province-importer/topology";
import { unwrappedGeom } from "~/lib/maps/wide-shapes";
import { createFakeMapLibre } from "~/tests/helpers/fake-maplibre";

type Area = Polygon | MultiPolygon;

const box = (west: number, south: number, east: number, north: number): Position[] => [
  [west, south],
  [east, south],
  [east, north],
  [west, north],
  [west, south],
];
const area = (...rings: Position[][]): Polygon => ({ type: "Polygon", coordinates: rings });

/** A nation from 170° to -170°, stored as nations across 180° are: one ring that jumps from 180 to -170. */
const NATION = area(box(170, 0, -170, 10));
/** A region from 178° to -178° inside it, in each form it can come in. */
const FORMS: [string, Area][] = [
  [
    "as the draw tool hands it over",
    sketchArea([
      [178, 2],
      [182, 2],
      [182, 4],
      [178, 4],
    ])!,
  ],
  ["past 180°", area(box(178, 2, 182, 4))],
  ["as a ring that jumps at 180°", area(box(178, 2, -178, 4))],
];

const partsOf = (g: Area) => (g.type === "Polygon" ? [g.coordinates] : g.coordinates);
/** Each part's west, south, east and north, west to east. */
const extents = (g: Area) =>
  partsOf(g)
    .map(([ring]) => {
      const [lngs, lats] = [0, 1].map((axis) => ring!.map((p) => p[axis]!));
      return [Math.min(...lngs!), Math.min(...lats!), Math.max(...lngs!), Math.max(...lats!)];
    })
    .sort((a, b) => a[0]! - b[0]!);
const WHOLE = [
  [-180, 2, -178, 4],
  [178, 2, 180, 4],
];

describe("a region across 180°", () => {
  it.each(FORMS)("is cut to its nation's border whole, %s", (_form, region) => {
    const geometry = clipGeometryToBorder(region, NATION);
    expect(extents(geometry)).toEqual(WHOLE);
  });

  it("loses only what lies outside the nation", () => {
    const geometry = clipGeometryToBorder(area(box(168, 2, 182, 4)), NATION);
    expect(extents(geometry)).toEqual([
      [-180, 2, -178, 4],
      [170, 2, 180, 4],
    ]);
  });

  it("is sent to the server in its stored form, also when it or a neighbour was dragged past 180°", () => {
    for (const [, region] of FORMS) expect(extents(polygonal(region) as Area)).toEqual(WHOLE);
    const plain = area(box(10, 0, 20, 10));
    expect(polygonal(plain)).toBe(plain);
  });

  it("saves a region that doesn't cross as before", () => {
    const region = area(box(12, 2, 14, 4));
    expect(clipGeometryToBorder(region, area(box(10, 0, 20, 10)))).toEqual(region);
  });
});

describe("reshaping a region in a nation across 180°", () => {
  /** Opens the region for reshaping on a map where a pointer event carries its own lng and lat. */
  const reshape = (geometry: Area, nation: Area = NATION) => {
    const fake = createFakeMapLibre();
    const canvas = document.createElement("canvas");
    Object.assign(fake.map, {
      getCanvas: () => canvas,
      dragPan: { enable: jest.fn(), disable: jest.fn() },
      setFilter: jest.fn(),
    });
    fake.map.addSource("editor-vedit-polygon", {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
    });
    const onGeometryUpdate = jest.fn();
    const region: EditorFeature = {
      id: "r1",
      type: "subdivision",
      name: "Seam",
      geometry,
      properties: {},
    };
    // The same objects on each render, as the editor holds them
    const features = [region];
    const { result } = renderHook(() =>
      useSubdivisionVertexEdit({
        map: fake.map,
        isLoaded: true,
        mode: "edit-subdivision",
        selectedFeature: region,
        features,
        countryGeometry: nation,
        onGeometryUpdate,
        snapEnabled: false,
      })
    );
    const shown = () => {
      const drawn = fake.sources.get("editor-vedit-polygon")!.data as {
        features: { geometry: Area }[];
      };
      return drawn.features[0]!.geometry;
    };
    /** Drags the corner at `from` to `to`; both are as the pointer has them, so past 180° beyond it. */
    const drag = (from: Position, to: Position) => {
      const rings = partsOf(shown()).flat();
      const ringIndex = rings.findIndex((r) => r.some(([x, y]) => x === from[0] && y === from[1]));
      const vertexIndex = rings[ringIndex]!.findIndex(([x, y]) => x === from[0] && y === from[1]);
      const pointer = (at: Position) => ({
        point: { x: at[0]! * 10, y: -at[1]! * 10 },
        lngLat: { lng: at[0]!, lat: at[1]! },
        originalEvent: { button: 0 },
        preventDefault: jest.fn(),
      });
      act(() => {
        fake.emit("mousedown:editor-vedit-vertices-layer", {
          ...pointer(from),
          features: [
            {
              properties: { ringIndex, vertexIndex },
              geometry: { type: "Point", coordinates: from },
            },
          ],
        });
        fake.emit("mousemove", pointer(to));
        window.dispatchEvent(new MouseEvent("mouseup"));
      });
    };
    const save = () => {
      act(() => result.current.finishVertexEdit());
      return extents(onGeometryUpdate.mock.calls[0]![1] as Area);
    };
    return { shown, drag, save, result, onGeometryUpdate };
  };

  it.each(FORMS)("opens it with its own ground, %s", (_form, region) => {
    expect(extents(reshape(region).shown())).toEqual(WHOLE);
  });

  it("leaves a region cut from border to border as it is stored, and saves nothing unchanged", () => {
    // The coast has more points than the region's straight side, a little of which reaches past it
    const nation = area([[0, 0], [10, 0], [10, 10], [5, 9], [0, 10], [0.01, 5], [0, 0]]); // prettier-ignore
    const region = area([[0, 10], [0, 0], [2, 0], [5, 9], [0, 10]]); // prettier-ignore
    const { shown, result, onGeometryUpdate } = reshape(region, nation);
    expect(shown()).toEqual(region);
    act(() => result.current.handleSave());
    act(() => result.current.finishVertexEdit());
    expect(onGeometryUpdate).not.toHaveBeenCalled();
    const again = reshape(region, nation);
    again.drag([2, 0], [3, 0]);
    expect(again.save()).toEqual([[0, 0, 5, 10]]);
  });

  it("moves a corner on the far side where it is dragged, and saves the region whole", () => {
    const { drag, save } = reshape(FORMS[0]![1]);
    drag([-178, 2], [-175, 2]);
    drag([-178, 4], [-175, 4]);
    expect(save()).toEqual([
      [-180, 2, -175, 4],
      [178, 2, 180, 4],
    ]);
  });

  it("lets a region be dragged on past 180°", () => {
    const { drag, save } = reshape(area(box(176, 2, 178, 4)));
    drag([178, 2], [182, 2]);
    drag([178, 4], [182, 4]);
    expect(save()).toEqual([
      [-180, 2, -178, 4],
      [176, 2, 180, 4],
    ]);
  });

  it("holds a corner at the nation's border, on the side it is dragged to", () => {
    const { drag, save } = reshape(area(box(176, 2, 178, 4)));
    drag([178, 2], [195, 2]);
    drag([178, 4], [195, 4]);
    expect(save()).toEqual([
      [-180, 2, -170, 4],
      [176, 2, 180, 4],
    ]);
  });
});

describe("the server's cut of a region across 180°", () => {
  /** The shape PostGIS is asked to cut, and the query it is asked with. */
  const askedFor = async (region: Area) => {
    const asked: { sql: string; shape: Area }[] = [];
    const db = {
      $queryRawUnsafe: (sql: string, _country?: string, shape?: string) => {
        if (shape) asked.push({ sql, shape: JSON.parse(shape) });
        return Promise.resolve([{ clipped: shape }]);
      },
    };
    resetPostGISCache();
    await clipAndValidatePolygon(db as unknown as PrismaClient, "c1", region);
    return asked[0]!;
  };
  afterAll(resetPostGISCache);

  it.each(FORMS)("reads it in two pieces, %s", async (_form, region) => {
    expect(extents((await askedFor(region)).shape)).toEqual(WHOLE);
  });

  it("reads a region that doesn't cross as it was sent", async () => {
    const region = area(box(12, 2, 14, 4));
    expect((await askedFor(region)).shape).toEqual(region);
  });

  it("cuts it with the nation's border split at 180° too", async () => {
    expect(COUNTRY_BORDER_SQL).toContain(unwrappedGeom("ml"));
    expect((await askedFor(NATION)).sql).toContain(COUNTRY_BORDER_SQL);
  });
});
