/**
 * The economy settings card saves what an admin moves (its sliders once had no Save, so nothing reached the engine),
 * and never writes a default over a live value: no form without the loaded settings.
 */
import "react";
import { fireEvent, render, screen } from "@testing-library/react";

const live = {
  globalGrowthFactor: 1.05,
  autoUpdate: true,
  botSyncEnabled: false,
  timeMultiplier: 4,
  baseInflationRate: 0.03,
  tierGrowthModifiers: {
    Impoverished: 1.2,
    Developing: 1,
    Developed: 1,
    Healthy: 1,
    Strong: 1,
    "Very Strong": 1,
    Extravagant: 0.9,
  },
  diminishingReturnsThreshold: 70_000,
  diminishingReturnsFactor: 0.4,
  minGrowthFloor: -0.05,
};
const mockQuery: { data?: object; error?: { message: string } } = {};
const mockSave = jest.fn();

jest.mock("~/trpc/react", () => ({
  api: {
    useUtils: () => ({}),
    admin: {
      getConfig: { useQuery: () => mockQuery },
      saveConfig: { useMutation: () => ({ mutate: mockSave, isPending: false }) },
      forceRecalculation: { useMutation: () => ({ mutate: jest.fn(), isPending: false }) },
    },
  },
}));
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

import { EconomicControlCard } from "~/app/admin/_components/platform/EconomicControlCard";

beforeEach(() => {
  delete mockQuery.data;
  delete mockQuery.error;
  mockSave.mockClear();
});

it("saves the changed setting with every live value kept", () => {
  mockQuery.data = live;
  render(<EconomicControlCard />);
  const save = screen.getByRole("button", { name: "Save settings" });
  expect(save).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Boom" }));
  fireEvent.click(save);
  expect(mockSave).toHaveBeenCalledWith({ ...live, globalGrowthFactor: 1.08 });
});

it("offers nothing to save when the live settings could not be read", () => {
  mockQuery.error = { message: "database down" };
  render(<EconomicControlCard />);
  expect(screen.getByText(/could not be loaded: database down/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Save settings" })).toBeNull();
});
