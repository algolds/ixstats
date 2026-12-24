import type { Feature } from "geojson";
import {
  allianceSections,
  autonomyWord,
  borderRows,
  domainRows,
  embassyRows,
  highlightTargets,
  mappedIds,
  pointsToFit,
  publicAlliances,
  RELATION_COLORS,
  type AllianceView,
  type EmbassyView,
  type LandBorderView,
  type RelationRow,
} from "~/lib/maps/relation-groups";

const border = (displayName: string, lengthKm: number, countryId: string | null = null) =>
  ({
    featureId: `f-${displayName}`,
    countryId,
    displayName,
    flag: null,
    lengthKm,
  }) as LandBorderView;
const alliance = (name: string, visibility: string, members: string[]): AllianceView => ({
  id: `a-${name}`,
  name,
  visibility,
  members: members.map((id) => ({ countryId: id, country: { id, name: id, flag: null } })),
});
const embassy = (country: string, role: "host" | "guest", status = "active"): EmbassyView => ({
  id: `e-${country}-${role}`,
  countryId: `c-${country}`,
  country,
  countryFlag: null,
  role,
  status,
});
const row = (countryId: string | null, featureId: string | null = null): RelationRow => ({
  key: `${countryId}:${featureId}`,
  countryId,
  featureId,
  name: "",
  flag: null,
  detail: null,
});
const names = (rows: RelationRow[]) => rows.map((r) => r.name);

describe("borderRows", () => {
  it("rounds a border to 10 km, and never to 0", () => {
    const rows = borderRows([border("Burgundie", 1863), border("Lapody", 78), border("Tip", 4.9)]);
    expect(rows.map((r) => r.detail)).toEqual(["1,860 km", "80 km", "under 10 km"]);
  });

  it("keeps territory with no nation record, by its feature", () => {
    expect(borderRows([border("Carnland", 1280)])[0]).toMatchObject({
      countryId: null,
      featureId: "f-Carnland",
    });
  });
});

describe("publicAlliances", () => {
  it("never lists a private or secret alliance, even for a member's player", () => {
    const listed = publicAlliances(
      [
        alliance("Open", "public", ["urcea", "lapody"]),
        alliance("Closed", "private", ["urcea", "rhotia"]),
        alliance("Hidden", "secret", ["urcea", "avonia"]),
      ],
      "urcea"
    );
    expect(listed.map((a) => a.name)).toEqual(["Open"]);
    expect(names(listed[0]!.members)).toEqual(["lapody"]);
  });
});

describe("allianceSections", () => {
  const two = publicAlliances(
    [
      alliance("North", "public", ["urcea", "lapody"]),
      alliance("South", "public", ["urcea", "rhotia"]),
    ],
    "urcea"
  );
  const highlighted = (id: string | null) =>
    allianceSections(two, id)
      .filter((s) => s.highlighted)
      .map((s) => s.title);

  it("highlights every alliance until one is chosen", () => {
    expect(highlighted(null)).toEqual(["North", "South"]);
    expect(highlighted("a-South")).toEqual(["South"]);
  });
});

describe("embassyRows", () => {
  it("leaves out closed embassies and splits abroad from hosted", () => {
    const { abroad, hosted } = embassyRows([
      embassy("Ardmore", "guest"),
      embassy("Fiannria", "host"),
      embassy("Yonderre", "guest", "closed"),
    ]);
    expect(names(abroad)).toEqual(["Ardmore"]);
    expect(names(hosted)).toEqual(["Fiannria"]);
  });
});

describe("domainRows", () => {
  const link = (name: string, relationshipType: string, autonomyLevel: number) => ({
    countryId: `c-${name}`,
    name,
    flag: null,
    relationshipType,
    autonomyLevel,
  });

  it("words autonomy", () => {
    expect([1, 0.75, 0.74, 0.5, 0.49, 0.25, 0.1].map(autonomyWord)).toEqual([
      "Full",
      "Full",
      "Broad",
      "Broad",
      "Limited",
      "Limited",
      "Minimal",
    ]);
  });

  it("puts the relationship and autonomy in words", () => {
    const { title, rows } = domainRows({
      sovereign: null,
      subjects: [
        link("Lariana", "real_union", 0.6),
        link("Venua'tino", "lon_mandate", 0.4),
        link("Elsewhere", "free_port", 0),
      ],
    });
    expect(title).toBe("Domains");
    expect(rows.map((r) => r.detail)).toEqual([
      "Real union, broad autonomy",
      "LoN mandate, limited autonomy",
      "Free port, minimal autonomy",
    ]);
  });

  it("shows Sovereign for a subject nation", () => {
    const { title, rows } = domainRows({
      sovereign: link("Urcea", "real_union", 0.9),
      subjects: [link("Isle", "vassal", 0.5)],
    });
    expect(title).toBe("Sovereign");
    expect(names(rows)).toEqual(["Urcea"]);
  });
});

describe("highlightTargets", () => {
  it("names each nation once, and unrecorded territory by its feature", () => {
    const rows = [row("urcea", "f-urcea"), row("urcea"), row(null, "f-carnland"), row(null)];
    expect(highlightTargets(rows)).toEqual({ countryIds: ["urcea"], featureIds: ["f-carnland"] });
  });
});

describe("what the camera fits", () => {
  const territory = (id: string, lng: number, lat: number, countryId: string | null): Feature => ({
    type: "Feature",
    geometry: {
      type: "Polygon",
      coordinates: [
        [
          [lng - 1, lat - 1],
          [lng + 1, lat + 1],
          [lng - 1, lat - 1],
        ],
      ],
    },
    properties: { _id: id, _countryId: countryId, _centroidLng: lng, _centroidLat: lat },
  });
  const political = [
    territory("f-urcea", 10, 10, "urcea"),
    territory("f-lapody", 30, 20, "lapody"),
    territory("f-carnland", 5, 25, null),
    territory("f-lost", 0, 0, "lost"),
  ];
  const URCEA = { featureId: "f-urcea", countryId: "urcea", centroidLng: 10, centroidLat: 10 };

  it("is the nation's outline and the centres of what is highlighted", () => {
    const targets = { countryIds: ["lapody"], featureIds: ["f-carnland"] };
    expect(pointsToFit(URCEA, targets, political)).toEqual({
      outline: [
        [9, 9],
        [11, 11],
        [9, 9],
      ],
      centres: [
        [30, 20],
        [5, 25],
      ],
    });
  });

  it("leaves out nations that aren't on this map or have no place on it", () => {
    const targets = { countryIds: ["faraway", "lost"], featureIds: [] };
    expect(pointsToFit(URCEA, targets, political).centres).toEqual([]);
  });

  it("is nothing when the nation itself isn't on the map, never 0, 0", () => {
    const faraway = { featureId: "x", countryId: "faraway", centroidLng: 0, centroidLat: 0 };
    expect(pointsToFit(faraway, { countryIds: ["lapody"], featureIds: [] }, political)).toEqual({
      outline: [],
      centres: [],
    });
  });

  it("knows what is on the map", () => {
    const ids = mappedIds(political);
    expect(ids.has("lapody") && ids.has("f-carnland")).toBe(true);
    expect(ids.has("faraway")).toBe(false);
  });
});

describe("RELATION_COLORS", () => {
  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((at) => {
      const v = parseInt(hex.slice(at, at + 2), 16) / 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };

  it("differs in lightness, and shows on a light and a dark list", () => {
    const levels = Object.values(RELATION_COLORS)
      .map(luminance)
      .sort((a, b) => a - b);
    const lightness = levels.map((y) => 116 * Math.cbrt(y) - 16);
    for (let i = 1; i < lightness.length; i++) {
      expect(lightness[i]! - lightness[i - 1]!).toBeGreaterThan(4);
    }
    const darkList = luminance("#17181c");
    for (const y of levels) {
      expect(1.05 / (y + 0.05)).toBeGreaterThanOrEqual(3);
      expect((y + 0.05) / (darkList + 0.05)).toBeGreaterThanOrEqual(3);
    }
  });
});
