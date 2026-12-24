import { globeView, type ViewArea } from "~/lib/maps/globe-view";
import { freeAreaOffset, freeAreaPadding } from "~/lib/maps/map-card-layout";

type Point = [number, number];
const EVEN = { top: 50, right: 50, bottom: 50, left: 50 };
const canvas = { width: 900, height: 900 };
const AREA: ViewArea = { canvas, padding: EVEN, maxZoom: 22 };
const EYE = 1.5 * canvas.height;
const rad = (degrees: number) => (degrees * Math.PI) / 180;

/** Where a point on the equator lands, in pixels right of the canvas's middle, for a view on the equator. */
function across(lng: number, view: { lng: number; zoom: number }) {
  const radius = (512 * 2 ** view.zoom) / (2 * Math.PI);
  const turn = rad(lng - view.lng);
  return (radius * Math.sin(turn) * EYE) / (EYE + radius * (1 - Math.cos(turn)));
}
/** Whether the point is this side of the horizon. */
function isSeen(lng: number, view: { lng: number; zoom: number }) {
  const radius = (512 * 2 ** view.zoom) / (2 * Math.PI);
  return Math.cos(rad(lng - view.lng)) >= radius / (radius + EYE) - 1e-6;
}

describe("globeView", () => {
  it("centres the points and fills the free area with them", () => {
    const view = globeView([[10, 0]], [[70, 0]], AREA)!;
    expect(view.lng).toBeCloseTo(40);
    expect(view.lat).toBeCloseTo(0);
    expect(across(10, view)).toBeCloseTo(-400, 0);
    expect(across(70, view)).toBeCloseTo(400, 0);
  });

  it("keeps clear of a card at one side", () => {
    const padding = { ...EVEN, right: 432 };
    const view = globeView([[10, 0]], [[70, 0]], { ...AREA, padding })!;
    expect(across(10, view)).toBeGreaterThanOrEqual(-401);
    expect(across(70, view)).toBeLessThanOrEqual(450 - 432 + 1);
    expect(across(70, view) - across(10, view)).toBeCloseTo(418, 0);
  });

  it("goes the short way across 180°", () => {
    expect(globeView([[170, 0]], [[-170, 0]], AREA)!.lng).toBeCloseTo(180);
  });

  it("fits the shorter side of the area", () => {
    const tall: [Point[], Point[]] = [[[0, -20]], [[0, 20]]];
    const low = globeView(...tall, {
      ...AREA,
      padding: { ...EVEN, top: 250, bottom: 250 },
    })!;
    expect(low.zoom).toBeLessThan(globeView(...tall, AREA)!.zoom - 0.8);
  });

  it("keeps the farthest point this side of the horizon", () => {
    const view = globeView([[0, 0]], [[140, 0]], AREA)!;
    expect(isSeen(0, view) && isSeen(140, view)).toBe(true);
  });

  it("leaves out the places too far round the world to be seen with the nation", () => {
    const near: Point[] = [
      [0, 0],
      [80, 0],
    ];
    const view = globeView([[45, 0]], [[-135, 0], ...near, [-120, 5]], AREA)!;
    expect(view).toEqual(globeView([[45, 0]], near, AREA));
  });

  it.each([
    ["phone", true, { width: 390, height: 844 }, 0.2],
    ["desktop", false, { width: 1440, height: 900 }, 1],
  ])(
    "centres a small nation in the free area at the largest zoom, on a %s",
    (_, isPhone, size, degrees) => {
      const [lng, lat] = [37.6, 50.9];
      const corners: Point[] = [
        [lng - degrees / 2, lat - degrees / 2],
        [lng + degrees / 2, lat + degrees / 2],
      ];
      const area = { canvas: size, padding: freeAreaPadding(isPhone), maxZoom: 6 };
      const view = globeView(corners, [], area)!;
      expect(view.zoom).toBeCloseTo(6);

      // Where the nation's middle lands, in pixels right of and below the canvas's middle
      const radius = (512 * 2 ** 6) / (2 * Math.PI * Math.cos(rad(view.lat)));
      const [turn, up, up0] = [rad(lng - view.lng), rad(lat), rad(view.lat)];
      const right = radius * Math.cos(up) * Math.sin(turn);
      const down =
        radius * (Math.sin(up0) * Math.cos(up) * Math.cos(turn) - Math.cos(up0) * Math.sin(up));
      const [offsetRight, offsetDown] = freeAreaOffset(isPhone);
      expect(Math.abs(right - offsetRight)).toBeLessThan(2);
      expect(Math.abs(down - offsetDown)).toBeLessThan(2);
    }
  );

  it("has no view without the nation", () => {
    expect(globeView([], [[10, 10]], AREA)).toBeNull();
  });
});
