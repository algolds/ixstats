/**
 * A generated route between cities either side of ±180° takes the short way, in the form a drawn route is stored in;
 * a nation needs no capital to get a network.
 */
import { generateTransportNetwork, type CityNode } from "~/lib/economy/transport-generator";
import { samplePolylinePoints } from "~/lib/maps/geo-math";

const city = (id: string, lng: number): CityNode => ({
  id,
  name: id,
  coordinates: [lng, 10],
  population: 1000,
  isCapital: id === "a",
  isCoastal: true,
});

const lines = (from: number, to: number) =>
  generateTransportNetwork({ cities: [city("a", from), city("b", to)] }, [
    "road",
    "ferry",
    "shipping_lane",
  ]).map((route) => route.geometry.coordinates);

describe.each([
  [179.5, -179.5, 180.5],
  [-179.5, 179.5, -180.5],
])("cities at %s and %s", (from, to, unwrappedTo) => {
  it("joins them by a continuous line, past ±180 as a drawn route is", () => {
    const routes = lines(from, to);
    expect(routes).toHaveLength(3);
    for (const line of routes) {
      expect(line[0]).toEqual([from, 10]);
      expect(line.at(-1)).toEqual([unwrappedTo, 10]);
      line.slice(1).forEach(([lng], i) => expect(Math.abs(lng! - line[i]![0])).toBeLessThan(0.2));
    }
  });

  it("is rated along the short way", () => {
    for (const line of lines(from, to))
      for (const [lng] of samplePolylinePoints(line, 20))
        expect(Math.abs(lng)).toBeGreaterThan(179.49);
  });
});

it.each([
  [175, -175, 185],
  [-175, 175, -185],
])("flies an air corridor from %s to %s the short way", (from, to, unwrappedTo) => {
  const [corridor] = generateTransportNetwork(
    { cities: [city("a", from), city("b", to)].map((c) => ({ ...c, hasAirport: true })) },
    ["air_corridor"]
  );
  const line = corridor!.geometry.coordinates;
  expect(line).toHaveLength(41);
  expect(line[0]![0]).toBeCloseTo(from, 6);
  expect(line.at(-1)![0]).toBeCloseTo(unwrappedTo, 6);
  line.slice(1).forEach(([lng], i) => expect(Math.abs(lng! - line[i]![0])).toBeLessThan(1));
});

it("leaves a route that stays in range as it was", () => {
  const [line] = lines(10, 11);
  expect(line!.at(-1)).toEqual([11, 10]);
});

it("joins every city of a nation without a capital, from the largest on", () => {
  const cities = [0, 1, 2].map((i) => ({
    ...city(`c${i}`, i),
    population: 1000 * (i + 1),
    isCapital: false,
  }));
  const roads = generateTransportNetwork({ cities }, ["road"]).map((r) => r.geometry.coordinates);
  expect(roads.map((line) => [line[0]![0], line.at(-1)![0]])).toEqual([
    [2, 1],
    [1, 0],
  ]);
});
