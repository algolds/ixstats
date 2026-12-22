/** @jest-environment node */
/** The admin's map style edits: what is stored for an edited style, and what the maps build from it. */
import {
  applyStyleEdits,
  currentStyleEdits,
  diffStyle,
  editedStyle,
  setCurrentStyleEdits,
  styleEditsSchema,
  type EditableStyle,
} from "~/lib/map-styles/style-edits";
import { buildBaseStyle } from "~/lib/maps/map-config";

const BASE: EditableStyle = {
  version: 8,
  layers: [
    { id: "sea", type: "background", paint: { "background-color": "#00f" } },
    { id: "roads", type: "line", minzoom: 4, paint: { "line-width": 1, "line-blur": 2 } },
  ],
};

it("stores only what changed in the built-in layers, and rebuilds the edited style from it", () => {
  const roads = { id: "roads", type: "line", maxzoom: 9, paint: { "line-width": ["zoom"] } };
  const sea = BASE.layers[0]!;
  const edits = diffStyle(BASE, { version: 8, layers: [roads, sea, { id: "mine" }] });

  expect(edits).toEqual({
    layers: {
      roads: { paint: { "line-width": ["zoom"], "line-blur": null }, minzoom: null, maxzoom: 9 },
    },
  });
  expect(applyStyleEdits(BASE, edits)).toEqual({ version: 8, layers: [sea, roads] });
  expect(BASE.layers[1]).toMatchObject({ minzoom: 4, paint: { "line-blur": 2 } });
});

it("stores nothing for an unchanged style or for layers left out", () => {
  expect(diffStyle(BASE, structuredClone(BASE))).toEqual({ layers: {} });
  expect(diffStyle(BASE, { layers: [] })).toEqual({ layers: {} });
});

it("does not read a whole style, as older rows hold, as edits", () => {
  expect(styleEditsSchema.safeParse(BASE).success).toBe(false);
});

it("puts the loaded edits on the maps and on the properties the map code sets itself", () => {
  const before = currentStyleEdits();
  setCurrentStyleEdits({
    layers: { "ocean-background": { paint: { "background-color": "#123456" } } },
  });
  const { layers } = buildBaseStyle() as EditableStyle;
  const ocean = editedStyle("ocean-background", "paint", "background-color", "#b3cde0");
  const land = editedStyle("fill-background", "paint", "fill-color", "#e8e5da");
  setCurrentStyleEdits(before);

  expect(layers.find(({ id }) => id === "ocean-background")?.paint).toEqual({
    "background-color": "#123456",
  });
  expect([ocean, land]).toEqual(["#123456", "#e8e5da"]);
});
