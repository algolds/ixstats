/**
 * @jest-environment node
 */
import type { PrismaClient } from "@prisma/client";
import {
  DEFAULT_REALM_STYLES,
  pickRealmStyle,
  resolveRealmStyles,
  type RealmMapStyle,
} from "~/lib/maps/realm-map-styles";
import {
  buildNationMapRenderUrl,
  buildPermanentMapRenderUrl,
} from "~/lib/maps/export-templates";
import { composeMapSvg, type MapRenderScene } from "~/server/modules/maps/map-render-svg";
import {
  encodeJpegAsPdf,
  encodeSvgOutput,
  renderNationAutoMap,
  renderRealmMap,
} from "~/server/modules/maps/map-render";

const SQUARE_A = {
  type: "Polygon" as const,
  coordinates: [
    [
      [0, 0],
      [20, 0],
      [20, 20],
      [0, 20],
      [0, 0],
    ],
  ],
};

const SQUARE_B = {
  type: "Polygon" as const,
  coordinates: [
    [
      [25, 0],
      [45, 0],
      [45, 20],
      [25, 20],
      [25, 0],
    ],
  ],
};

const SAMPLE_SCENE: MapRenderScene = {
  realmName: "Aurelia <Test>",
  radiusKm: 6371,
  layers: [
    {
      layerType: "background",
      featureId: "land-1",
      displayName: "Mainland",
      countryId: null,
      fill: null,
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [-10, -10],
            [60, -10],
            [60, 35],
            [-10, 35],
            [-10, -10],
          ],
        ],
      },
    },
    {
      layerType: "political",
      featureId: "nat-a",
      displayName: "Solaria",
      countryId: "c-solaria",
      fill: "#3b82f6",
      geometry: SQUARE_A,
    },
    {
      layerType: "political",
      featureId: "nat-b",
      displayName: "Vesperia",
      countryId: "c-vesperia",
      fill: "#10b981",
      geometry: SQUARE_B,
    },
    {
      layerType: "rivers",
      featureId: "riv-1",
      displayName: "Great River",
      countryId: null,
      fill: null,
      geometry: {
        type: "LineString",
        coordinates: [
          [5, 18],
          [12, 10],
          [18, 2],
        ],
      },
    },
  ],
  subdivisions: [
    {
      name: "North Reach",
      fill: "#60a5fa",
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [0, 10],
            [20, 10],
            [20, 20],
            [0, 20],
            [0, 10],
          ],
        ],
      },
    },
  ],
  cities: [
    { name: "Solis", coordinates: [10, 10], isNationalCapital: true },
    { name: "Port Dawn", coordinates: [16, 4], isNationalCapital: false },
  ],
  labels: [{ text: "Sea of Glass", coordinates: [-5, 25], fontSize: 14, isRealmLabel: true }],
};

describe("Batch 4 saved map styles & URL builders", () => {
  it("merges custom saved styles with built-in defaults and picks defaultStyleId", () => {
    const custom: RealmMapStyle = {
      ...DEFAULT_REALM_STYLES[0]!,
      id: "imperial-atlas",
      name: "Imperial Atlas",
      preset: "custom",
      labelFont: "serif",
      showGrid: true,
    };
    const merged = resolveRealmStyles([custom]);
    expect(merged.map((s) => s.id)).toEqual(
      expect.arrayContaining(["political", "physical", "regional", "imperial-atlas"])
    );
    expect(pickRealmStyle([custom], undefined, "imperial-atlas").id).toBe("imperial-atlas");
    expect(pickRealmStyle([custom], "physical", "imperial-atlas").id).toBe("physical");
    expect(pickRealmStyle([custom], "missing-style", "imperial-atlas").id).toBe("imperial-atlas");
  });

  it("builds permanent realm render URLs and automatic nation locator/detail URLs", () => {
    const url = buildPermanentMapRenderUrl({
      realm: "my-realm",
      style: "physical",
      template: "poster",
      format: "pdf",
      dpi: 300,
      bbox: [-10.1234, -5.5, 20.9999, 15],
      title: "World Atlas",
      showLegend: true,
      showScaleBar: false,
      download: true,
    });
    expect(url).toContain("/api/map-render/my-realm?");
    expect(url).toContain("style=physical");
    expect(url).toContain("template=poster");
    expect(url).toContain("format=pdf");
    expect(url).toContain("dpi=300");
    expect(url).toContain("bbox=-10.123%2C-5.5%2C21%2C15");
    expect(url).toContain("legend=1");
    expect(url).toContain("scale=0");
    expect(url).toContain("download=1");

    const nationUrl = buildNationMapRenderUrl("my-realm", "c-solaria", "locator", {
      format: "png",
      version: 7,
    });
    expect(nationUrl).toBe("/api/map-render/my-realm/nation/c-solaria?kind=locator&format=png&v=7");
  });
});

describe("Batch 4 server SVG / PNG / PDF map renderer", () => {
  it("composes vector SVG with title, legend, scale bar, compass, inset, and escaped XML", () => {
    const svg = composeMapSvg(SAMPLE_SCENE, {
      template: "poster",
      style: DEFAULT_REALM_STYLES[0]!,
      title: "Aurelia & Friends",
      subtitle: "Year 2026",
      attribution: "Cartography Dept",
      showTitle: true,
      showLegend: true,
      showScaleBar: true,
      showCompass: true,
      showInset: true,
    });
    expect(svg).toContain("<svg ");
    expect(svg).toContain("Aurelia &amp; Friends");
    expect(svg).toContain("Year 2026");
    expect(svg).toContain("Cartography Dept");
    expect(svg).toContain("Legend");
    expect(svg).toContain("Solaria");
    expect(svg).toContain("Solis");
    expect(svg).toContain("km");
    expect(svg).toContain("</svg>");
  });

  it("omits furniture when toggled off and highlights the target nation in locator mode", () => {
    const svg = composeMapSvg(SAMPLE_SCENE, {
      template: "locator",
      style: DEFAULT_REALM_STYLES[0]!,
      highlightFeatureId: "nat-a",
      locatorMode: true,
      showTitle: false,
      showLegend: false,
      showScaleBar: false,
      showCompass: false,
      showInset: false,
    });
    expect(svg).not.toContain("Legend");
    expect(svg).toContain(DEFAULT_REALM_STYLES[0]!.palette.highlightColor);
  });

  it("wraps a JPEG buffer into a valid single-page PDF 1.4 document", () => {
    const fakeJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]);
    const pdf = encodeJpegAsPdf(fakeJpeg, 800, 600, 595, 446);
    const text = pdf.toString("latin1");
    expect(text.startsWith("%PDF-1.4\n")).toBe(true);
    expect(text).toContain("/Filter /DCTDecode");
    expect(text).toContain("/MediaBox [0 0 595 446]");
    expect(text.trimEnd().endsWith("%%EOF")).toBe(true);
  });

  it("encodes composed SVG into SVG, PNG, and print-ready PDF outputs", async () => {
    const svg = composeMapSvg(SAMPLE_SCENE, {
      template: "locator",
      style: DEFAULT_REALM_STYLES[0]!,
    });

    const svgOut = await encodeSvgOutput(svg, "svg", "locator", 72);
    expect(svgOut.contentType).toContain("image/svg+xml");
    expect(svgOut.body.toString("utf8")).toContain("<svg ");

    const pngOut = await encodeSvgOutput(svg, "png", "locator", 72);
    expect(pngOut.contentType).toBe("image/png");
    // PNG magic signature: 89 50 4E 47
    expect(pngOut.body.subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]));

    const pdfOut = await encodeSvgOutput(svg, "pdf", "locator", 72);
    expect(pdfOut.contentType).toBe("application/pdf");
    expect(pdfOut.body.subarray(0, 8).toString("latin1")).toBe("%PDF-1.4");
    expect(pdfOut.body.toString("latin1").trimEnd().endsWith("%%EOF")).toBe(true);
  });

  it("renders realm & automatic nation locator/detail maps with mapVersion-keyed ETags", async () => {
    let mapVersion = 3;
    const fakeDb = {
      realm: {
        findUnique: jest.fn(async () => ({
          name: "Aurelia",
          slug: "aurelia",
          mapVersion,
          settings: {
            map: {
              defaultStyleId: "regional",
            },
          },
        })),
      },
      country: {
        findFirst: jest.fn(async ({ where }: { where: { OR: Array<{ id?: string; slug?: string }> } }) => {
          const ref = where.OR[0]?.id;
          return ref === "c-solaria" || ref === "solaria"
            ? { id: "c-solaria", name: "Solaria" }
            : null;
        }),
      },
      mapLayer: {
        findMany: jest.fn(
          async ({ where }: { where?: { countryId?: string; featureId?: string; layerType?: string | { in: string[] } } } = {}) => {
            const all = SAMPLE_SCENE.layers.map((l) => ({
              layerType: l.layerType,
              featureId: l.featureId,
              displayName: l.displayName,
              countryId: l.countryId,
              properties: l.fill ? { fill: l.fill } : {},
              geometry: l.geometry,
            }));
            return all.filter((l) => {
              if (where?.countryId && l.countryId !== where.countryId) return false;
              if (where?.featureId && l.featureId !== where.featureId) return false;
              if (typeof where?.layerType === "string" && l.layerType !== where.layerType) return false;
              return true;
            });
          }
        ),
        findFirst: jest.fn(async ({ where }: { where: { countryId?: string; featureId?: string } }) =>
          where.countryId === "c-solaria" || where.featureId === "nat-a"
            ? {
                featureId: "nat-a",
                displayName: "Solaria",
                countryId: "c-solaria",
                geometry: SQUARE_A,
              }
            : null
        ),
      },
      mapLabel: { findMany: jest.fn(async () => []) },
      subdivision: {
        findMany: jest.fn(async () =>
          SAMPLE_SCENE.subdivisions.map((s) => ({
            name: s.name,
            color: s.fill,
            geometry: s.geometry,
          }))
        ),
      },
      city: { findMany: jest.fn(async () => SAMPLE_SCENE.cities) },
    } as unknown as PrismaClient;

    const first = await renderRealmMap(fakeDb, "realm-1", { template: "poster", format: "svg" });
    expect(first.etag).toContain("v3");
    expect(first.body.toString("utf8")).toContain("Solaria");

    // Border change bumps mapVersion → ETag automatically invalidates
    mapVersion = 4;
    const second = await renderRealmMap(fakeDb, "realm-1", { template: "poster", format: "svg" });
    expect(second.etag).toContain("v4");
    expect(second.etag).not.toBe(first.etag);

    const locator = await renderNationAutoMap(fakeDb, "realm-1", "solaria", "locator", {
      format: "svg",
    });
    expect(locator).not.toBeNull();
    expect(locator?.body.toString("utf8")).toContain("<svg ");

    const detail = await renderNationAutoMap(fakeDb, "realm-1", "c-solaria", "detail", {
      format: "svg",
    });
    expect(detail).not.toBeNull();
    expect(detail?.body.toString("utf8")).toContain("Solaria");
    expect(detail?.body.toString("utf8")).toContain("Solis");

    const missing = await renderNationAutoMap(fakeDb, "realm-1", "nonexistent", "locator", {
      format: "svg",
    });
    expect(missing).toBeNull();
  });

  it("highlights and frames all shapes of a multi-island archipelago nation in renderNationAutoMap", async () => {
    const islandWest = {
      type: "Polygon" as const,
      coordinates: [[[0, 0], [5, 0], [5, 5], [0, 5], [0, 0]]],
    };
    const islandEast = {
      type: "Polygon" as const,
      coordinates: [[[30, 0], [35, 0], [35, 5], [30, 5], [30, 0]]],
    };
    const fakeDb = {
      realm: {
        findUnique: jest.fn(async () => ({
          name: "Archipelago Realm",
          slug: "arch",
          mapVersion: 9,
          settings: {},
        })),
      },
      country: {
        findFirst: jest.fn(async () => ({ id: "c-arch", name: "Isles of Sol" })),
      },
      mapLayer: {
        findMany: jest.fn(async () => [
          {
            layerType: "political",
            featureId: "isles-west",
            displayName: "Isles of Sol",
            countryId: "c-arch",
            properties: { fill: "#3b82f6" },
            geometry: islandWest,
          },
          {
            layerType: "political",
            featureId: "isles-east",
            displayName: "Isles of Sol",
            countryId: "c-arch",
            properties: { fill: "#3b82f6" },
            geometry: islandEast,
          },
        ]),
      },
      mapLabel: { findMany: jest.fn(async () => []) },
      subdivision: { findMany: jest.fn(async () => []) },
      city: { findMany: jest.fn(async () => []) },
    } as unknown as PrismaClient;

    const locator = await renderNationAutoMap(fakeDb, "realm-arch", "c-arch", "locator", {
      format: "svg",
    });
    expect(locator).not.toBeNull();
    const svg = locator!.body.toString("utf8");
    const highlightColor = DEFAULT_REALM_STYLES[0]!.palette.highlightColor;
    // Both islands should be highlighted in locator mode.
    const matches = svg.match(new RegExp(`fill="${highlightColor}"`, "g")) ?? [];
    expect(matches.length).toBeGreaterThanOrEqual(2);
  });

  it("closes antimeridian-split polygon sub-rings cleanly in composeMapSvg", () => {
    const antimeridianScene: MapRenderScene = {
      realmName: "Pacific Test",
      radiusKm: 6371,
      layers: [
        {
          layerType: "political",
          featureId: "cross-date-line",
          displayName: "DateLine",
          countryId: "c-dl",
          fill: "#3b82f6",
          geometry: {
            type: "Polygon",
            coordinates: [
              [
                [175, 0],
                [179, 0],
                [179, 5],
                [175, 5],
                [-179, 5],
                [-175, 5],
                [-175, 0],
                [-179, 0],
              ],
            ],
          },
        },
      ],
      subdivisions: [],
      cities: [],
      labels: [],
    };
    const svg = composeMapSvg(antimeridianScene, {
      template: "locator",
      style: DEFAULT_REALM_STYLES[0]!,
      showTitle: false,
      showLegend: false,
      showScaleBar: false,
      showCompass: false,
      showInset: false,
    });
    // Both sub-rings (east side + west side of 180°) must be closed with Z.
    const pathMatch = svg.match(/<path d="([^"]+)"/);
    expect(pathMatch?.[1]).toBeDefined();
    expect((pathMatch?.[1]?.match(/Z/g) ?? []).length).toBe(2);
  });
});
