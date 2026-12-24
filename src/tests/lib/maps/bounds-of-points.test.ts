import { boundsOfPoints } from "~/lib/maps/bounds-of-points";

describe("boundsOfPoints", () => {
  it("goes the short way across 180°", () => {
    expect(
      boundsOfPoints([
        [170, 10],
        [-170, -10],
      ])
    ).toEqual([
      [170, -10],
      [190, 10],
    ]);
  });

  it("bounds ordinary points", () => {
    expect(
      boundsOfPoints([
        [10, 5],
        [20, -5],
      ])
    ).toEqual([
      [10, -5],
      [20, 5],
    ]);
  });

  it("gives a single point a zero-size box", () => {
    expect(boundsOfPoints([[-42, 7]])).toEqual([
      [-42, 7],
      [-42, 7],
    ]);
  });

  it("is null for no points", () => {
    expect(boundsOfPoints([])).toBeNull();
  });
});
