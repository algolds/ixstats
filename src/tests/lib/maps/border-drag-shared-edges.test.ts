import type { Polygon } from "geojson";
import { dragBorderVertex, startBorderDrag } from "~/lib/maps/border-drag";

const square = (x: number): Polygon => ({
  type: "Polygon",
  coordinates: [
    [
      [x, 0],
      [x + 1, 0],
      [x + 1, 1],
      [x, 1],
      [x, 0],
    ],
  ],
});

// A and B share the edge x = 1; vertex 1 of A is (1, 0), which B also has.
const vertex = { ringIndex: 0, vertexIndex: 1, coord: [1, 0] };

describe("moving shared edges", () => {
  it("moves the neighbour's matching vertex by default", () => {
    const start = startBorderDrag("A", square(0), { B: square(1) }, vertex);
    expect(start.partners).toEqual([{ featureId: "B", ringIndex: 0, vertexIndex: 0 }, { featureId: "B", ringIndex: 0, vertexIndex: 4 }]);
    expect(Object.keys(dragBorderVertex(start, [1.2, -0.2]).moved)).toContain("B");
  });

  it("leaves neighbours alone when shared edges are not moved", () => {
    const start = startBorderDrag("A", square(0), { B: square(1) }, vertex, { moveSharedEdges: false });
    expect(start.partners).toEqual([]);
    expect(dragBorderVertex(start, [1.2, -0.2]).moved.B).toBeUndefined();
  });
});
