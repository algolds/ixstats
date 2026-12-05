/**
 * @jest-environment jsdom
 */
import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { MultiPolygon, Polygon } from "geojson";
import { sanitizeRegionShape, splitPolygon } from "~/lib/maps/border-editor";
import { buildTopologyIndex, cascadeMoveRefs, vkey } from "~/lib/maps/topology-engine";
import { TraceImagePanel } from "~/components/maps/editor/building/TraceImagePanel";
import { DeleteNationShapeDialog } from "~/components/maps/editor/building/DeleteNationShapeDialog";
import { HistoryList } from "~/components/maps/editor/outline/HistoryList";

if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

const mockInspectResult: {
  data: {
    regionCount: number;
    cities: Array<{ id: string; name: string }>;
    pois: Array<{ id: string; name: string }>;
    peaks: Array<{ id: string; name: string }>;
    storyPins: Array<{ id: string; name: string }>;
  } | undefined;
  isLoading: boolean;
  isError: boolean;
  error: { message: string } | null;
} = {
  data: undefined,
  isLoading: false,
  isError: false,
  error: null,
};

interface MockHistoryEntry {
  id: string;
  summary: string;
  byName: string;
  createdAt: string;
  revertedAt: string | null;
  canRevert: boolean;
}

const mockHistoryResult: {
  data: { items: MockHistoryEntry[]; nextCursor: string | null } | undefined;
  isLoading: boolean;
  isFetching: boolean;
  error: { message: string } | null;
} = {
  data: undefined,
  isLoading: false,
  isFetching: false,
  error: null,
};

const mockHistoryFetch = jest.fn();

jest.mock("~/hooks/useNotify", () => ({
  useNotify: () => ({ success: jest.fn(), error: jest.fn(), info: jest.fn() }),
}));

jest.mock("~/components/maps/core/MapRealmContext", () => ({
  useMapRealm: () => "ostrava",
}));

jest.mock("~/trpc/react", () => ({
  api: {
    useUtils: () => ({
      geoEditor: {
        mapHistory: {
          invalidate: jest.fn(),
          fetch: (...args: unknown[]) => mockHistoryFetch(...args),
        },
        mapUndoState: { invalidate: jest.fn() },
      },
      geo: {
        getMapLayer: { invalidate: jest.fn() },
        getPoliticalFeatures: { invalidate: jest.fn() },
      },
    }),
    geoEditor: {
      inspectDeleteNationShape: {
        useQuery: () => mockInspectResult,
      },
      deleteNationShape: {
        useMutation: () => ({ mutate: jest.fn(), isPending: false }),
      },
      mapHistory: {
        useQuery: () => mockHistoryResult,
      },
      mapUndoState: {
        useQuery: () => ({ data: { undo: null, redo: null } }),
      },
      revertMapChange: {
        useMutation: () => ({ mutate: jest.fn(), isPending: false }),
      },
    },
  },
}));

describe("Batch C geometry fixes (#14)", () => {
  it("sanitizeRegionShape preserves MultiPolygon islands and holes when dropping a degenerate ring", () => {
    const mp: MultiPolygon = {
      type: "MultiPolygon",
      coordinates: [
        // Island 1: valid outer + degenerate tiny hole (dropped) + valid hole (preserved)
        [
          [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]],
          [[1, 1], [1.0001, 1], [1, 1]], // invalid (< 4 vertices)
          [[2, 2], [4, 2], [4, 4], [2, 4], [2, 2]],
        ],
        // Island 2: valid outer
        [
          [[20, 0], [30, 0], [30, 10], [20, 10], [20, 0]],
        ],
      ],
    };

    const cleaned = sanitizeRegionShape(mp, mp).geometry as MultiPolygon;
    expect(cleaned.type).toBe("MultiPolygon");
    expect(cleaned.coordinates).toHaveLength(2);
    expect(cleaned.coordinates[0]).toHaveLength(2); // outer + valid hole
    expect(cleaned.coordinates[1]).toHaveLength(1); // island 2 intact
  });

  it("sanitizeRegionShape strips a wrap-around spike without corrupting closure", () => {
    // Vertex 0 at [5, 0] is a needle spike protruding backwards from [0, 0] -> [0, 10]
    const spiked: Polygon = {
      type: "Polygon",
      coordinates: [
        [
          [0, 0],
          [10, 0],
          [10, 10],
          [0, 10],
          [0, 0],
          [5, 0.00001], // thin backtrack spike right before closing
          [0, 0],
        ],
      ],
    };
    const cleaned = sanitizeRegionShape(spiked, spiked).geometry as Polygon;
    expect(cleaned.type).toBe("Polygon");
    const ring = cleaned.coordinates[0]!;
    expect(ring[0]).toEqual(ring[ring.length - 1]);
    expect(ring.length).toBeGreaterThanOrEqual(4);
    expect(ring.length).toBeLessThan(7);
  });

  it("splitPolygon produces clean halves in both split line directions and preserves islands", () => {
    const mp: MultiPolygon = {
      type: "MultiPolygon",
      coordinates: [
        [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]],
        [[[20, 0], [30, 0], [30, 10], [20, 10], [20, 0]]],
      ],
    };

    const forward = splitPolygon(mp, [[-2, 5], [12, 5]]);
    const reversed = splitPolygon(mp, [[12, 5], [-2, 5]]);

    expect(forward).not.toBeNull();
    expect(reversed).not.toBeNull();
    // Both halves should have valid closed rings, and the untouched island [20..30] must survive on one side
    const countPolys = (g: Polygon | MultiPolygon) =>
      g.type === "Polygon" ? 1 : g.coordinates.length;
    expect(countPolys(forward![0]) + countPolys(forward![1])).toBe(3);
    expect(countPolys(reversed![0]) + countPolys(reversed![1])).toBe(3);

    // U-shaped cut entering and exiting the same bottom edge in reverse edge order (x=7 then x=3)
    const box: Polygon = {
      type: "Polygon",
      coordinates: [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]],
    };
    const uSplit = splitPolygon(box, [
      [7, -2],
      [7, 5],
      [3, 5],
      [3, -2],
    ]);
    expect(uSplit).not.toBeNull();
    const ringA = (uSplit![0] as Polygon).coordinates[0]!;
    const ringB = (uSplit![1] as Polygon).coordinates[0]!;
    expect(ringA[0]).toEqual(ringA[ringA.length - 1]);
    expect(ringB[0]).toEqual(ringB[ringB.length - 1]);
    // Both halves should have positive non-degenerate area and sum to the original box area (100)
    const polyArea = (ring: number[][]) => {
      let s = 0;
      for (let i = 0; i < ring.length - 1; i++) {
        s += ring[i]![0]! * ring[i + 1]![1]! - ring[i + 1]![0]! * ring[i]![1]!;
      }
      return Math.abs(s) / 2;
    };
    expect(polyArea(ringA) + polyArea(ringB)).toBeCloseTo(100, 4);
  });

  it("cascadeMoveRefs moves only captured partner refs without welding unrelated vertices", () => {
    const geomA: Polygon = {
      type: "Polygon",
      coordinates: [[[0, 0], [5, 0], [5, 5], [0, 5], [0, 0]]],
    };
    const geomB: Polygon = {
      type: "Polygon",
      coordinates: [[[5, 0], [10, 0], [10, 5], [5, 5], [5, 0]]],
    };
    const geomC: Polygon = {
      type: "Polygon",
      coordinates: [[[6, 0], [10, 0], [10, 5], [6, 5], [6, 0]]],
    };
    const geoms = new Map<string, Polygon | MultiPolygon>([
      ["a", geomA],
      ["b", geomB],
      ["c", geomC],
    ]);
    const topo = buildTopologyIndex([
      { id: "a", geometry: geomA },
      { id: "b", geometry: geomB },
      { id: "c", geometry: geomC },
    ]);
    const captured = topo.get(vkey([5, 0])) ?? [];
    expect(captured.map((r) => r.featureId).sort()).toEqual(["a", "b"]);

    // Drag across [6, 0] (where C sits) then continue to [7, 0] — C must stay untouched
    const step1 = cascadeMoveRefs(geoms, captured, [6, 0]);
    expect(step1.has("c")).toBe(false);
    const merged1 = new Map(geoms);
    for (const [k, v] of step1) merged1.set(k, v);

    const step2 = cascadeMoveRefs(merged1, captured, [7, 0]);
    expect(step2.has("c")).toBe(false);
    expect((step2.get("a") as Polygon).coordinates[0]![1]).toEqual([7, 0]);
    expect((step2.get("b") as Polygon).coordinates[0]![0]).toEqual([7, 0]);
    expect((merged1.get("c") as Polygon).coordinates[0]![0]).toEqual([6, 0]);
  });
});

describe("Batch C UI error & input fixes (#16)", () => {
  beforeEach(() => {
    mockInspectResult.data = undefined;
    mockInspectResult.isLoading = false;
    mockInspectResult.isError = false;
    mockInspectResult.error = null;
    mockHistoryResult.data = undefined;
    mockHistoryResult.isLoading = false;
    mockHistoryResult.isFetching = false;
    mockHistoryResult.error = null;
    mockHistoryFetch.mockReset();
  });

  it("TraceImagePanel allows typing a leading minus sign and warns on inverted bounds", () => {
    const onChange = jest.fn();
    const { rerender } = render(
      <TraceImagePanel
        trace={{
          url: "blob:test",
          fileName: "scan.png",
          bounds: [10, -10, 20, 10],
          opacity: 0.5,
          visible: true,
        }}
        onChange={onChange}
        onFitToView={() => null}
      />
    );

    const west = screen.getByLabelText("West lng") as HTMLInputElement;
    fireEvent.change(west, { target: { value: "-" } });
    expect(west.value).toBe("-");
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.change(west, { target: { value: "-40" } });
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ bounds: [-40, -10, 20, 10] })
    );

    rerender(
      <TraceImagePanel
        trace={{
          url: "blob:test",
          fileName: "scan.png",
          bounds: [30, -10, 20, 10],
          opacity: 0.5,
          visible: true,
        }}
        onChange={onChange}
        onFitToView={() => null}
      />
    );
    expect(screen.getByRole("alert")).toHaveTextContent(/Inverted bounds/i);
  });

  it("DeleteNationShapeDialog shows error and disables Delete when inspection fails", () => {
    mockInspectResult.isError = true;
    mockInspectResult.error = { message: "Database timeout" };

    render(
      <DeleteNationShapeDialog
        open
        onOpenChange={jest.fn()}
        realm="ostrava"
        featureId="f1"
        displayName="Caphiria"
        onDeleted={jest.fn()}
      />
    );

    expect(screen.getByRole("alert")).toHaveTextContent(/Database timeout/);
    expect(screen.getByRole("button", { name: "Delete shape" })).toBeDisabled();
  });

  it("HistoryList shows query errors instead of empty state and paginates via nextCursor", async () => {
    mockHistoryResult.error = { message: "Forbidden" };
    mockHistoryResult.data = undefined;

    const { rerender } = render(<HistoryList />);
    expect(screen.getByRole("alert")).toHaveTextContent(/Forbidden/);
    expect(screen.queryByText(/No saved changes match/)).not.toBeInTheDocument();

    // Now return page 1 with a nextCursor and verify cursor pagination appends page 2
    mockHistoryResult.error = null;
    mockHistoryResult.data = {
      items: [
        {
          id: "h1",
          summary: "Edited border",
          byName: "Alice",
          createdAt: "2026-12-04T12:00:00.000Z",
          revertedAt: null,
          canRevert: true,
        },
      ],
      nextCursor: "cursor-page-2",
    };
    mockHistoryFetch.mockResolvedValue({
      items: [
        {
          id: "h2",
          summary: "Earlier edit",
          byName: "Bob",
          createdAt: "2026-12-03T12:00:00.000Z",
          revertedAt: null,
          canRevert: true,
        },
      ],
      nextCursor: null,
    });

    rerender(<HistoryList />);
    const loadMore = screen.getByRole("button", { name: "Load earlier changes" });
    await act(async () => {
      fireEvent.click(loadMore);
    });

    await waitFor(() => {
      expect(mockHistoryFetch).toHaveBeenCalledWith(
        expect.objectContaining({ cursor: "cursor-page-2", limit: 50 })
      );
      expect(screen.getByText("Earlier edit")).toBeInTheDocument();
    });
  });
});
