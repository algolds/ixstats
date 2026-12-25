/** The pin panel's Temperature and Rain rows, and the year's chart under them. */
import React from "react";
import { render, screen, within } from "@testing-library/react";
import MapPinInfoPanel from "~/components/maps/core/MapPinInfoPanel";

type Server = NonNullable<React.ComponentProps<typeof MapPinInfoPanel>["serverResult"]>;

const monthlyClimate = {
  temps: [8, 9, 11, 14, 17, 21, 25, 24, 21, 17, 13, 10],
  rains: [80, 70, 60, 50, 40, 20, 10, 20, 40, 60, 80, 90],
  meanTemperature: 16,
  annualRain: 620,
};
const TEMPERATURE = "about 16 °C, from 8 °C in January to 25 °C in July";
const RAIN = "about 620 mm a year, wettest in December";

function renderWith(extra: Partial<Server>) {
  const serverResult = {
    coordinates: { lng: 1, lat: 2 },
    elevation: null,
    climate: { climateId: "Cs", climateName: "Subtropical Dry Summer (Cs)", color: null },
    country: null,
    subdivision: null,
    ...extra,
  } as Server;
  return render(
    <MapPinInfoPanel
      pinPosition={{ lng: 1, lat: 2 }}
      clientResult={null}
      serverResult={serverResult}
      isServerLoading={false}
      onClose={() => undefined}
    />
  );
}

describe("MapPinInfoPanel climate through the year", () => {
  it("adds Temperature and Rain after Climate", () => {
    const { container } = renderWith({ monthlyClimate });
    const text = container.textContent ?? "";
    const places = ["Climate", "Temperature", "Rain", "Country"].map((label) =>
      text.indexOf(label)
    );
    expect(places).toEqual([...places].sort((a, b) => a - b));
    expect(places[0]).toBeGreaterThanOrEqual(0);
    expect(screen.getByText(TEMPERATURE)).toBeTruthy();
    expect(screen.getByText(RAIN)).toBeTruthy();
  });

  it("shows neither row without a reading", () => {
    renderWith({ monthlyClimate: null });
    expect(screen.queryByText("Temperature")).toBeNull();
    expect(screen.queryByText("Rain")).toBeNull();
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("says when the months could not be read, and only then", () => {
    const { unmount } = renderWith({ monthlyClimate: null, monthlyClimateFailed: true });
    expect(screen.getByText(/Temperature and rain could not be read/)).toBeTruthy();
    expect(screen.getByText("Subtropical Dry Summer (Cs)")).toBeTruthy();
    unmount();
    renderWith({ monthlyClimate: null, monthlyClimateFailed: false });
    expect(screen.queryByText(/could not be read/)).toBeNull();
  });

  it("names the chart with both sentences and tables the twelve months", async () => {
    renderWith({ monthlyClimate });
    const chart = await screen.findByRole("img", {
      name: `Temperature ${TEMPERATURE}. Rain ${RAIN}.`,
    });
    expect(chart).toBeTruthy();
    const table = screen.getByRole("table");
    expect(table.className).toContain("sr-only");
    expect(within(table).getAllByRole("row")).toHaveLength(13);
    expect(within(table).getByRole("row", { name: /December 10 °C 90 mm/ })).toBeTruthy();
  });
});
