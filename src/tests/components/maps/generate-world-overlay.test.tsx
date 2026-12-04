/**
 * The Generate world page: a guided run over the live map. Only the realm's map editors (not Ixnay) get the steps;
 * everyone else reads why they cannot. The panel itself is stubbed here; its sections are tested with WorldPanel.
 */
import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { GenerateWorldOverlay } from "~/components/maps/world/GenerateWorldOverlay";

interface FakeDisplay {
  realmName: string;
  realmSlug: string;
  canEdit: boolean;
  isIxnay: boolean;
  mapPowers?: { map_generate: boolean };
}

let mockDisplay: FakeDisplay | undefined;

jest.mock("~/components/maps/core/hooks/useRealmMapDisplay", () => ({
  useRealmMapDisplay: () => mockDisplay,
}));

jest.mock("~/components/maps/editor/panels/WorldPanel", () => {
  const { createElement } = require("react");
  return {
    WorldPanel: ({ step }: { step?: string }) =>
      createElement("p", { "data-testid": "world-panel" }, `step ${step}`),
  };
});

const editor: FakeDisplay = {
  realmName: "Ost Rava",
  realmSlug: "ost-rava",
  canEdit: true,
  isIxnay: false,
  mapPowers: { map_generate: true },
};

describe("GenerateWorldOverlay", () => {
  beforeEach(() => {
    mockDisplay = editor;
  });

  it("opens on the start step with no Back button", () => {
    render(<GenerateWorldOverlay map={null} onExit={jest.fn()} />);
    expect(screen.getByRole("heading", { name: "Start from a preset" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Back" })).not.toBeInTheDocument();
    expect(screen.getByTestId("world-panel")).toHaveTextContent("step start");
  });

  it("moves to the tune step on Next", () => {
    render(<GenerateWorldOverlay map={null} onExit={jest.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByRole("heading", { name: "Tune the world" })).toBeInTheDocument();
    expect(screen.getByTestId("world-panel")).toHaveTextContent("step tune");
    expect(screen.getByRole("button", { name: "Back" })).toBeInTheDocument();
  });

  it("tells Ixnay viewers that only the realm's map editors can generate it", () => {
    mockDisplay = { ...editor, isIxnay: true };
    render(<GenerateWorldOverlay map={null} onExit={jest.fn()} />);
    expect(
      screen.getByText("Only the realm's map editors can generate its world.")
    ).toBeInTheDocument();
    expect(screen.queryByTestId("world-panel")).not.toBeInTheDocument();
  });

  it("tells viewers who cannot edit the realm map the same", () => {
    mockDisplay = { ...editor, canEdit: false };
    render(<GenerateWorldOverlay map={null} onExit={jest.fn()} />);
    expect(
      screen.getByText("Only the realm's map editors can generate its world.")
    ).toBeInTheDocument();
    expect(screen.queryByTestId("world-panel")).not.toBeInTheDocument();
  });

  it("tells officers without map_generate they cannot generate the world", () => {
    mockDisplay = { ...editor, mapPowers: { map_generate: false } };
    render(<GenerateWorldOverlay map={null} onExit={jest.fn()} />);
    expect(
      screen.getByText("Only the realm's map editors can generate its world.")
    ).toBeInTheDocument();
    expect(screen.queryByTestId("world-panel")).not.toBeInTheDocument();
  });

  it("calls onExit from Done", () => {
    const onExit = jest.fn();
    render(<GenerateWorldOverlay map={null} onExit={onExit} />);
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onExit).toHaveBeenCalledTimes(1);
  });
});
