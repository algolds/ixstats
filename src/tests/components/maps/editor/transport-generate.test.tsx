/**
 * The Generate tab of the transport panel: a refused generation is said there, and an older success notice goes. The
 * panel and the editor's menu refetch the same reads after a generation.
 */
import React from "react";
import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { EditorConfirmHost } from "~/components/maps/editor/components/EditorConfirmDialog";
import { useEditorServerMutations } from "~/components/maps/editor/hooks/useEditorOverlayServices";
import { TransportPropertyForm } from "~/components/maps/editor/properties/TransportPropertyForm";

const REFUSAL = "No routes could be generated from these cities and route types.";
const mockOutcome = { error: null as string | null };
const mockSent = jest.fn();
const mockRefetched = jest.fn();

jest.mock("~/trpc/react", () => {
  const React = jest.requireActual<typeof import("react")>("react");
  const query = () => ({ data: undefined, isLoading: false });
  const read = (name: string) => ({ invalidate: async () => mockRefetched(name) });
  return {
    api: {
      useUtils: () => ({
        transport: {
          getCountryRoutes: read("getCountryRoutes"),
          getAllRoutesGeoJSON: read("getAllRoutesGeoJSON"),
          getTransportStats: read("getTransportStats"),
        },
      }),
      geoCore: { recalculateGeoProfiles: { useMutation: () => ({}) } },
      geoFeatures: { simplifySubdivisions: { useMutation: () => ({}) } },
      transport: {
        generateRoutes: {
          useMutation: ({ onSuccess }: { onSuccess: () => void }) => {
            const [error, setError] = React.useState<{ message: string } | null>(null);
            const mutate = (input: object) => {
              mockSent(input);
              setError(mockOutcome.error ? { message: mockOutcome.error } : null);
              if (!mockOutcome.error) onSuccess();
            };
            return { mutate, error, isPending: false };
          },
        },
        deleteRoute: { useMutation: () => ({ mutate: () => undefined }) },
        getCountryRoutes: { useQuery: query },
        getAllRoutesGeoJSON: { useQuery: query },
      },
    },
  };
});

// A Radix tab opens on mouse down
const openGenerate = () => fireEvent.mouseDown(screen.getByRole("tab", { name: "Generate" }));
const generate = () => fireEvent.click(screen.getByRole("button", { name: /Generate Routes/ }));

it("says why nothing was generated, in place of the earlier success", () => {
  render(<TransportPropertyForm countryId="k1" onCancel={() => undefined} />);
  openGenerate();
  generate();
  openGenerate();
  expect(screen.getByRole("status").textContent).toContain("Routes generated successfully!");
  expect(screen.queryByRole("alert")).toBeNull();

  mockOutcome.error = REFUSAL;
  generate();

  expect(screen.getByRole("alert").textContent).toBe(REFUSAL);
  expect(screen.queryByText("Routes generated successfully!")).toBeNull();
});

it("says that replacing the network removes hand-drawn routes and hubs as well", () => {
  render(<TransportPropertyForm countryId="k1" onCancel={() => undefined} />);
  openGenerate();
  const box = screen.getByRole("checkbox", {
    name: "Replace all of this nation's routes and hubs, hand-drawn ones too",
  });
  expect(box.getAttribute("aria-checked")).toBe("false");
});

it("asks before it replaces them, and only then", async () => {
  mockOutcome.error = null;
  mockSent.mockClear();
  render(
    <>
      <TransportPropertyForm countryId="k1" onCancel={() => undefined} />
      <EditorConfirmHost />
    </>
  );
  openGenerate();
  fireEvent.click(screen.getByRole("checkbox", { name: /Replace all/ }));
  generate();
  const cancel = await screen.findByRole("button", { name: "Cancel" });
  expect(screen.getByRole("alertdialog")).toHaveTextContent(/hand-drawn.*rail, highway/);
  await act(async () => fireEvent.click(cancel));
  expect(mockSent).not.toHaveBeenCalled();

  generate();
  await act(async () =>
    fireEvent.click(await screen.findByRole("button", { name: "Replace routes" }))
  );
  expect(mockSent).toHaveBeenCalledWith({
    countryId: "k1",
    routeTypes: ["rail", "highway"],
    clearExisting: true,
  });
});

it.each([
  [
    "the panel",
    () => {
      render(<TransportPropertyForm countryId="k1" onCancel={() => undefined} />);
      openGenerate();
      generate();
    },
  ],
  [
    "the editor's menu",
    () => {
      const editor = {} as Parameters<typeof useEditorServerMutations>[0];
      const { result } = renderHook(() => useEditorServerMutations(editor));
      act(() => result.current.generateTransport.mutate({ countryId: "k1" }));
    },
  ],
])("refetches the routes, the world's routes and the totals after generating from %s", (_, run) => {
  mockOutcome.error = null;
  mockRefetched.mockClear();
  run();
  expect(mockRefetched.mock.calls.flat().sort()).toEqual([
    "getAllRoutesGeoJSON",
    "getCountryRoutes",
    "getTransportStats",
  ]);
});

it("announces the success in a box that was there before, on the tab the panel moves to", () => {
  mockOutcome.error = null;
  render(<TransportPropertyForm countryId="k1" onCancel={() => undefined} />);
  openGenerate();
  const box = screen.getByRole("status");
  expect(box).toBeEmptyDOMElement();
  generate();
  expect(screen.getByRole("tab", { name: /Routes/ })).toHaveAttribute("aria-selected", "true");
  expect(screen.getByRole("status")).toBe(box);
  expect(box).toHaveTextContent("Routes generated successfully!");
});
