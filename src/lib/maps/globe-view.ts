import { boundsOfPoints } from "./bounds-of-points";

type Point = [lng: number, lat: number];

export interface ViewArea {
  canvas: { width: number; height: number };
  /** Pixels at each side of the canvas to keep the points out of. */
  padding: { top: number; right: number; bottom: number; left: number };
  maxZoom: number;
}
interface Camera {
  centre: Point;
  /** The globe's, in pixels. */
  radius: number;
}

/** Pixels round the globe at zoom 0. */
const TILE = 512;
/** MapLibre's eye is this many canvas heights from the ground (its 36.87° field of view). */
const EYE = 1.5;
/** The smallest globe worth showing, by radius in canvas heights. */
const SMALLEST = 0.3;
/** Keeps the view off the poles, where turning loses its meaning. */
const MAX_LAT = 80;
/** Enough to settle within a pixel or so. */
const ROUNDS = 24;

const rad = (degrees: number) => (degrees * Math.PI) / 180;
const deg = (radians: number) => (radians * 180) / Math.PI;

/** A point on a globe of radius 1 turned to `centre`: right, up, and how far it faces the viewer. */
function onGlobe([lng, lat]: Point, [lng0, lat0]: Point) {
  const [turn, phi, phi0] = [rad(lng - lng0), rad(lat), rad(lat0)];
  return {
    x: Math.cos(phi) * Math.sin(turn),
    y: Math.cos(phi0) * Math.sin(phi) - Math.sin(phi0) * Math.cos(phi) * Math.cos(turn),
    facing: Math.sin(phi0) * Math.sin(phi) + Math.cos(phi0) * Math.cos(phi) * Math.cos(turn),
  };
}

/** The largest globe on which a point is still this side of the horizon. */
const horizon = (facing: number, eye: number) =>
  facing < 1 ? (Math.max(facing, 0) * eye) / (1 - facing) : Infinity;

/** The points' box: its corners, the middles of its sides and, fifth, its centre. */
function edgesOf(points: Point[]): Point[] {
  const bounds = boundsOfPoints(points);
  if (!bounds) return [];
  const [[west, south], [east, north]] = bounds;
  const [lng, lat] = [(west + east) / 2, (south + north) / 2];
  return [west, lng, east].flatMap((x) => [south, lat, north].map((y): Point => [x, y]));
}

/** MapLibre keeps the ground scale of Mercator at the centre's latitude. */
const zoomOf = (radius: number, lat: number) =>
  Math.log2((2 * Math.PI * radius * Math.cos(rad(lat))) / TILE);
const radiusAt = (zoom: number, lat: number) =>
  (TILE * 2 ** zoom) / (2 * Math.PI * Math.cos(rad(lat)));

/** At most 30° a step, so a turn never overshoots the globe. */
const turnFor = (pixels: number, radius: number) =>
  deg(Math.asin(Math.max(-0.5, Math.min(0.5, pixels / radius))));

const middle = (values: number[]) => (Math.min(...values) + Math.max(...values)) / 2;
const spread = (values: number[]) => Math.max(...values) - Math.min(...values);

/**
 * Turns and sizes the globe, step by step, until the points fill the free area. The globe itself stays in the middle
 * of the canvas, so a free area to one side turns it. Null when the points can't all be seen at once.
 */
function cameraFor(
  points: Point[],
  start: Point,
  { canvas, padding, maxZoom }: ViewArea
): Camera | null {
  const eye = EYE * canvas.height;
  const smallest = SMALLEST * canvas.height;
  const width = canvas.width - padding.left - padding.right;
  const height = canvas.height - padding.top - padding.bottom;
  // From the canvas's middle to the free area's: right and up
  const aside = { x: (padding.left - padding.right) / 2, y: (padding.bottom - padding.top) / 2 };
  let [lng, lat] = start;
  let radius = canvas.height / 2;
  let limit = Infinity;

  for (let round = 0; round < ROUNDS; round++) {
    const seen = points.map((point) => onGlobe(point, [lng, lat]));
    // What lies farther back looks smaller
    const scaleOf = (facing: number) => (radius * eye) / (eye + radius * (1 - facing));
    const xs = seen.map(({ x, facing }) => x * scaleOf(facing));
    const ys = seen.map(({ y, facing }) => y * scaleOf(facing));
    lng += turnFor(middle(xs) - aside.x, radius) / Math.cos(rad(lat));
    lat = Math.max(-MAX_LAT, Math.min(MAX_LAT, lat + turnFor(middle(ys) - aside.y, radius)));

    limit = Math.min(...seen.map(({ facing }) => horizon(facing, eye)));
    const grow = Math.min(2, width / spread(xs), height / spread(ys));
    // The turn depends on the size, so the largest zoom counts here and not afterwards
    const largest = Math.min(limit, radiusAt(maxZoom, lat));
    radius = Math.max(smallest, Math.min(radius * grow, largest));
  }
  return radius <= limit ? { centre: [lng, lat], radius } : null;
}

/**
 * The centre and zoom that show the points on a globe. MapLibre's `fitBounds` misses on a globe once a padded box is
 * about 80° wide. When the points can't all be seen at once, those farthest from `own` are left out.
 */
export function globeView(
  own: Point[],
  others: Point[],
  area: ViewArea
): { lng: number; lat: number; zoom: number } | null {
  const home = edgesOf(own);
  const start = home[4];
  if (!start) return null;
  const nearest = [...others].sort((a, b) => onGlobe(b, start).facing - onGlobe(a, start).facing);
  let camera = cameraFor([...home, ...nearest], start, area);
  while (!camera && nearest.pop()) camera = cameraFor([...home, ...nearest], start, area);

  const { centre, radius } = camera ?? { centre: start, radius: SMALLEST * area.canvas.height };
  return { lng: centre[0], lat: centre[1], zoom: zoomOf(radius, centre[1]) };
}
