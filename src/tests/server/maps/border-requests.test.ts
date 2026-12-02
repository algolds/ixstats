import type { Polygon } from "geojson";
import { playerBorderProblem } from "~/server/modules/maps/border-requests";

const rect = (x0: number, x1: number): Polygon => ({
  type: "Polygon",
  coordinates: [[[x0, 0], [x1, 0], [x1, 1], [x0, 1], [x0, 0]]],
});
const urcea = { featureId: "f2", name: "Urcea", geometry: rect(1, 2) };

describe("a player's border request", () => {
  it("is accepted when it stays off its neighbours", () => {
    expect(playerBorderProblem({ proposed: rect(0, 1), neighbours: [urcea], neighbourUpdates: 0, applyDirectly: false })).toBeNull();
  });

  it("can never be applied directly", () => {
    expect(playerBorderProblem({ proposed: rect(0, 1), neighbours: [], neighbourUpdates: 0, applyDirectly: true })).toBe(
      "Your border change goes to your realm's map editors for approval"
    );
  });

  it("may not move a neighbour's border", () => {
    expect(playerBorderProblem({ proposed: rect(0, 1), neighbours: [urcea], neighbourUpdates: 1, applyDirectly: false })).toBe(
      "You can change only your own border, not a neighbour's"
    );
  });

  it("is refused when it overlaps a neighbour, naming it", () => {
    expect(playerBorderProblem({ proposed: rect(0, 1.5), neighbours: [urcea], neighbourUpdates: 0, applyDirectly: false })).toBe(
      "Your border overlaps Urcea. Move it back to the shared edge"
    );
  });

  it("is refused when the border crosses itself", () => {
    const bowtie: Polygon = { type: "Polygon", coordinates: [[[0, 0], [1, 1], [1, 0], [0, 1], [0, 0]]] };
    expect(playerBorderProblem({ proposed: bowtie, neighbours: [], neighbourUpdates: 0, applyDirectly: false })).toBe(
      "Your border crosses itself"
    );
  });
});
