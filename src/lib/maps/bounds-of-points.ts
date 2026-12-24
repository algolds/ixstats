/**
 * The smallest box holding every point, as [[west, south], [east, north]]. A box that crosses the
 * 180° line has an east above 180, so a camera fitting it goes the short way round.
 */
export function boundsOfPoints(
  points: ReadonlyArray<readonly [lng: number, lat: number]>
): [[number, number], [number, number]] | null {
  if (points.length === 0) return null;
  const lngs = points.map(([lng]) => lng).sort((a, b) => a - b);
  const lats = points.map(([, lat]) => lat);
  // The box leaves out the widest empty arc of the circle: it starts just after it.
  let west = lngs[0]!;
  let east = lngs[lngs.length - 1]!;
  let widest = west + 360 - east;
  for (let i = 1; i < lngs.length; i++) {
    const gap = lngs[i]! - lngs[i - 1]!;
    if (gap > widest) {
      widest = gap;
      west = lngs[i]!;
      east = lngs[i - 1]! + 360;
    }
  }
  return [
    [west, Math.min(...lats)],
    [east, Math.max(...lats)],
  ];
}
