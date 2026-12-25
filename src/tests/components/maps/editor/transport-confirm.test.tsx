/**
 * "Generate transport" in the editor's menu replaces every route and hub of the nation, so it asks first, says what
 * goes, and a stray Enter keeps the network.
 */
jest.mock("~/trpc/react", () => ({
  api: {
    useUtils: () => ({}),
    realms: { map: { updateSettings: { useMutation: () => ({}) } } },
  },
}));
jest.mock("~/hooks/useNotify", () => ({ useNotify: () => mockNotify }));
jest.mock("~/components/maps/core/hooks/useRealmMapDisplay", () => ({
  useRealmMapDisplay: () => null,
}));
jest.mock("~/components/maps/editor/components/useGeoJsonTransfer", () => ({
  useGeoJsonTransfer: () => ({}),
}));

import { act, fireEvent, render, screen } from "@testing-library/react";
import { EditorConfirmHost } from "~/components/maps/editor/components/EditorConfirmDialog";
import type { MapEditorOverlayReturnState } from "~/components/maps/editor/hooks/useMapEditorOverlayState";
import { useEditorMenuActions } from "~/components/maps/editor/shell/useEditorMenuActions";

const mockNotify = { success: jest.fn(), error: jest.fn() };
const generate = jest.fn(async (_input: object) => ({ routesCreated: 4, totalLengthKm: 900 }));

function Menu({ routes }: { routes: number }) {
  const state = {
    isAdmin: true,
    activeCountryId: "c1",
    editor: {
      allFeatures: Array.from({ length: routes }, (_, i) => ({ id: `${i}`, type: "route" })),
    },
    generateTransport: { isPending: false, mutateAsync: generate },
    recalculateGeo: {},
    simplifyAll: {},
  } as object as MapEditorOverlayReturnState;
  const { adminItems } = useEditorMenuActions(
    state,
    { current: null },
    { onImport: jest.fn(), onShowShortcuts: jest.fn() }
  );
  const item = adminItems.find((i) => i.id === "transport")!;
  return <button onClick={item.onSelect}>{item.label}</button>;
}

const open = (routes: number) => {
  render(
    <>
      <Menu routes={routes} />
      <EditorConfirmHost />
    </>
  );
  fireEvent.click(screen.getByRole("button", { name: /Generate transport/ }));
};

describe("generating transport from the editor's menu", () => {
  beforeEach(() => jest.clearAllMocks());

  it("says what is replaced and keeps it on Cancel, where the focus is", async () => {
    open(3);
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent(/hand-drawn/);
    expect(dialog).toHaveTextContent(/3 routes/);
    const cancel = screen.getByRole("button", { name: "Cancel" });
    expect(cancel).toHaveFocus();
    await act(async () => fireEvent.click(cancel));
    expect(generate).not.toHaveBeenCalled();
    expect(mockNotify.error).not.toHaveBeenCalled();
  });

  it("replaces them once confirmed", async () => {
    open(1);
    await act(async () =>
      fireEvent.click(await screen.findByRole("button", { name: "Replace routes" }))
    );
    expect(generate).toHaveBeenCalledWith({
      countryId: "c1",
      routeTypes: ["rail", "highway"],
      clearExisting: true,
    });
    expect(mockNotify.success).toHaveBeenCalledWith("Generated 4 routes (900 km)");
  });
});
