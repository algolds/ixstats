/** @jest-environment jsdom */
import { fireEvent, render, screen } from "@testing-library/react";
import { AnalyticsLegend } from "~/components/maps/core/AnalyticsLegend";
import { buildDefaultVisibility } from "~/lib/maps/overlay-registry";

const visibility = { ...buildDefaultVisibility(), health: true };

it("offers a retry when the overlay could not load, and loads otherwise", () => {
  const retry = jest.fn();
  const { rerender } = render(<AnalyticsLegend overlayVisibility={visibility} overlayData={{}} />);
  expect(screen.getByText("Loading…")).toBeInTheDocument();

  rerender(
    <AnalyticsLegend
      overlayVisibility={visibility}
      overlayData={{}}
      overlayRetries={{ health: retry }}
    />
  );
  expect(screen.queryByText("Loading…")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(retry).toHaveBeenCalled();
});
