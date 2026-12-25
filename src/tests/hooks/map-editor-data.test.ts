/**
 * The map editor never loses or clobbers what a cartographer did: a refetch of the selected feature keeps its unsaved
 * edits (another feature reloads), a write sends only what it changes (a moved city keeps its name and capital
 * flag), carries the neighbours a reshape moved, and a duplicate is never a second capital or a second claim on the
 * original's wiki page.
 *
 * Folds useEditorFeatureProperties, useEditorActionWriter and duplicateFeature.
 */
import { act, renderHook } from "@testing-library/react";
import type { SelectedCountry } from "~/components/maps/core/IxWorldMap";

const calls: Array<{ proc: string; input: Record<string, unknown> }> = [];
let idCounter = 0;
const mockMutations = new Map<string, { mutateAsync: jest.Mock }>();
let mockDetails: { wikiPageTitle: string | null; properties: Record<string, unknown> } | undefined;

function mockMutationFor(proc: string) {
  let m = mockMutations.get(proc);
  if (!m) {
    m = {
      mutateAsync: jest.fn(async (input: Record<string, unknown>) => {
        calls.push({ proc, input });
        return { id: `new-${++idCounter}` };
      }),
    };
    mockMutations.set(proc, m);
  }
  return m;
}

jest.mock("~/trpc/react", () => {
  const router = (name: string) =>
    new Proxy(
      {},
      {
        get: (_t, proc: string) => ({
          useMutation: () => mockMutationFor(`${name}.${proc}`),
          useQuery: () => ({ data: undefined, refetch: jest.fn() }),
          invalidate: jest.fn(),
        }),
      }
    );
  const mutation = { useMutation: () => ({ mutate: jest.fn(), isPending: false }) };
  return {
    api: {
      useUtils: () => ({ geoCore: router("geoCore"), transport: router("transport") }),
      geoCore: router("geoCore"),
      geoFeatures: router("geoFeatures"),
      countryGeo: router("countryGeo"),
      transport: router("transport"),
      geoEditor: {
        getFeatureDetails: { useQuery: () => ({ data: mockDetails, refetch: jest.fn() }) },
        updateFeatureProperties: mutation,
        createCountryFromShape: mutation,
      },
    },
  };
});
jest.mock("~/hooks/useNotify", () => ({ notifyFromStore: jest.fn() }));

import { useEditorFeatureProperties } from "~/components/maps/editor/hooks/state/useEditorFeatureProperties";
import { useEditorActionWriter } from "~/hooks/map-editor/useEditorActionWriter";
import { buildDuplicateInput, useMapEditor } from "~/hooks/useMapEditor";

const writer = () => renderHook(() => useEditorActionWriter({ countryId: "country-1" })).result;

beforeEach(() => {
  calls.length = 0;
  idCounter = 0;
});

it("reads the selected shape's raw properties from its stored record", () => {
  mockDetails = { wikiPageTitle: "A", properties: { colour: "red" } };
  const { result } = renderHook(() =>
    useEditorFeatureProperties({
      mapSelectedCountry: { featureId: "f1", displayName: "f1" } as SelectedCountry,
      realm: undefined as never,
      refetchValidation: () => undefined,
    })
  );
  expect(result.current.parsedProperties).toEqual({ colour: "red" });
});

it("updates a city move with its coordinates only, never its name or capital flag", async () => {
  const result = writer();
  await act(() =>
    result.current.applyAction({
      featureType: "city",
      featureId: "city-1",
      newData: { coordinates: [3, 4] },
    })
  );
  expect(calls).toEqual([
    {
      proc: "geoFeatures.updateCity",
      input: { countryId: "country-1", cityId: "city-1", coordinates: [3, 4] },
    },
  ]);
});

it("creates and deletes a feature through the writer", async () => {
  const result = writer();
  let createdId: string | undefined;
  await act(async () => {
    createdId = await result.current.recreateFeature("poi", {
      name: "Tower",
      category: "military",
      coordinates: [5, 6],
      population: null,
    });
  });
  expect(createdId).toBe("new-1");
  await act(() => result.current.deleteFeatureById("poi", createdId!));
  expect(calls.map((c) => c.proc)).toEqual(["geoFeatures.createPOI", "geoFeatures.deletePOI"]);
  expect(calls[1]!.input).toEqual({ countryId: "country-1", poiId: "new-1" });
});

it("tells the reshape whether the region was saved, and shows why not", async () => {
  const { result } = renderHook(() => useMapEditor("country-1"));
  const shape = { type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] }; // prettier-ignore
  const save = () => act(() => result.current.updateSubdivisionGeometry("sub-1", shape));
  mockMutationFor("geoFeatures.updateSubdivision").mutateAsync.mockRejectedValueOnce(
    new Error("The server is away")
  );
  expect(await save()).toBe(false);
  expect(result.current.mutationError).toBe("The server is away");
  expect(await save()).toBe(true);
  expect(result.current.mutationError).toBeNull();
});

it("sends the neighbours a region reshape moved with it", async () => {
  const result = writer();
  const g1 = {
    type: "Polygon",
    coordinates: [
      [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 0],
      ],
    ],
  };
  const g2 = {
    type: "Polygon",
    coordinates: [
      [
        [1, 0],
        [2, 0],
        [2, 1],
        [1, 0],
      ],
    ],
  };
  await act(() =>
    result.current.applyAction({
      featureType: "subdivision",
      featureId: "sub-1",
      newData: { geometry: g1 },
      cascadedUpdates: [{ featureId: "sub-2", newData: { geometry: g2 } }],
    })
  );
  expect(calls[0]!.input).toEqual({
    countryId: "country-1",
    subdivisionId: "sub-1",
    geometry: g1,
    cascadedNeighbors: [{ subdivisionId: "sub-2", geometry: g2 }],
  });
});

it("makes a duplicate of a capital city no capital and no second claim on its wiki page", () => {
  const copy = buildDuplicateInput({
    id: "city-1",
    type: "city",
    name: "Riverdale",
    coordinates: [10, 20],
    properties: {
      cityType: "city",
      population: 50000,
      isNationalCapital: true,
      isSubdivisionCapital: true,
      wikiPageTitle: "Riverdale",
    },
  }) as Record<string, unknown>;
  expect(copy).toMatchObject({
    name: "Riverdale (copy)",
    population: 50000,
    isNationalCapital: false,
    isSubdivisionCapital: false,
    wikiPageTitle: undefined,
  });
  expect(copy.coordinates).not.toEqual([10, 20]);
});
