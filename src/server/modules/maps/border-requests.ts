/**
 * What stops a player's own border request (owner ruling 2026-12-01): players change only their own border, never a
 * neighbour's, never directly, and never onto a neighbour; the request then goes to the realm's map editors.
 */
import type { MultiPolygon, Polygon } from "geojson";
import { shapeIssues } from "~/lib/maps/editor/shape-issues";

type Area = Polygon | MultiPolygon;

interface PlayerBorderRequest {
  proposed: Area;
  neighbours: readonly { featureId: string; name: string; geometry: Area }[];
  neighbourUpdates: number;
  applyDirectly: boolean;
}

/** Why the request is refused, in words for the player; null when it may be filed. */
export function playerBorderProblem(request: PlayerBorderRequest): string | null {
  if (request.applyDirectly) return "Your border change goes to your realm's map editors for approval";
  if (request.neighbourUpdates > 0) return "You can change only your own border, not a neighbour's";
  const issues = shapeIssues(request.proposed, request.neighbours);
  if (issues.some((i) => i.kind === "self-intersection")) return "Your border crosses itself";
  const overlap = issues.find((i) => i.kind === "overlap");
  return overlap ? `Your border overlaps ${overlap.with ?? "a neighbour"}. Move it back to the shared edge` : null;
}
