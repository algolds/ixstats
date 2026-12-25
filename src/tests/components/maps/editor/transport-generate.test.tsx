/** The Generate tab of the transport panel: a refused generation is said there, and an older success notice goes. */
import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { EditorConfirmHost } from "~/components/maps/editor/components/EditorConfirmDialog";
import { TransportPropertyForm } from "~/components/maps/editor/properties/TransportPropertyForm";

const REFUSAL = "No routes could be generated from these cities and route types.";
const mockOutcome = { error: null as string | null };
const mockSent = jest.fn();

jest.mock("~/trpc/react", () => {
  const React = jest.requireActual<typeof import("react")>("react");
  const query = () => ({ data: undefined, isLoading: false });
  const invalidate = () => Promise.resolve();
  return {
    api: {
      useUtils: () => ({
        transport: {
          getCountryRoutes: { invalidate },
          getAllRoutesGeoJSON: { invalidate },
          getTransportStats: { invalidate },
        },
      }),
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
