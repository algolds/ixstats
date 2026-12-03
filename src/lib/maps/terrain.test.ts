import {
  colorReliefRamp,
  DEFAULT_TERRAIN,
  readTerrainPrefs,
  TERRAIN_PITCH,
  terrainOn,
  writeTerrainPrefs,
} from "./terrain";

describe("terrainOn", () => {
  it("is 3D only while the camera is tilted, and never in 2D mode", () => {
    expect(terrainOn("auto", 0)).toBe(false);
    expect(terrainOn("auto", TERRAIN_PITCH)).toBe(true);
    expect(terrainOn("auto", 60)).toBe(true);
    expect(terrainOn("off", 60)).toBe(false);
  });
});

it("gives the Terrain style an opaque sea that lightens toward the coast and leaves land clear", () => {
  const ramp = colorReliefRamp(true) as unknown[];
  const colour = (at: number) => ramp[ramp.indexOf(at) + 1];
  expect(colour(-6000)).toMatch(/^#[0-9a-f]{6}$/);
  expect(colour(-1)).not.toBe(colour(-6000));
  expect(colour(0)).toBe("rgba(0, 0, 0, 0)");
  expect(ramp.indexOf(0)).toBe(ramp.length - 2);
});

it("leaves the sea clear and ramps from sea level up through the elevation key, in rising order", () => {
  const ramp: readonly unknown[] = colorReliefRamp();
  expect(ramp.slice(3, 5)).toEqual([0, "rgba(0, 0, 0, 0)"]);
  const stops = ramp.slice(3).filter((_, i) => i % 2 === 0) as number[];
  for (let i = 1; i < stops.length; i++) expect(stops[i]!).toBeGreaterThan(stops[i - 1]!);
  expect(ramp.at(-1)).toMatch(/^#[0-9a-f]{6}$/);
});

it("stores the viewer's choice and falls back to the default for anything else", () => {
  localStorage.clear();
  expect(readTerrainPrefs()).toEqual(DEFAULT_TERRAIN);
  writeTerrainPrefs({ mode: "off", exaggeration: 2.5 });
  expect(readTerrainPrefs()).toEqual({ mode: "off", exaggeration: 2.5 });
  localStorage.setItem("ixmaps:terrain", '{"mode":"x","exaggeration":99}');
  expect(readTerrainPrefs()).toEqual(DEFAULT_TERRAIN);
});
