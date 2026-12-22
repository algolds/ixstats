import type { TransportSegmentInput } from "~/lib/maps/transport-vehicle-sim";
import { distanceKm } from "~/lib/maps/geo-math";

export interface FlightArcData {
  id: string;
  source: [number, number];
  target: [number, number];
  height: number;
  segmentId: string;
}

export interface HubPillarData {
  id: string;
  lng: number;
  lat: number;
  elevation: number;
}

/** One flight arc per air corridor, rising in proportion to its length (capped at 120 km). */
export function buildFlightArcs(segments: TransportSegmentInput[]): FlightArcData[] {
  const arcs: FlightArcData[] = [];
  for (const seg of segments) {
    if (seg.routeType !== "air_corridor") continue;
    const coords = seg.geometry?.coordinates;
    const source = coords?.[0];
    const target = coords?.[coords.length - 1];
    if (!coords || coords.length < 2 || !source || !target) continue;

    arcs.push({
      id: `arc-${seg.id}`,
      source,
      target,
      height: Math.min(distanceKm(source, target) * 120, 120000),
      segmentId: seg.id,
    });
  }
  return arcs;
}

/** Hub pillars at the air-corridor endpoints. */
export function buildHubPillars(flightArcs: FlightArcData[]): HubPillarData[] {
  const airportCoords = new Map<string, [number, number]>();
  for (const { source, target } of flightArcs) {
    for (const p of [source, target]) airportCoords.set(`${p[0].toFixed(3)},${p[1].toFixed(3)}`, p);
  }
  return [...airportCoords.values()].map(([lng, lat], i) => ({
    id: `derived-hub-${i}`,
    lng,
    lat,
    elevation: 8000,
  }));
}
