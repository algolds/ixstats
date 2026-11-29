/**
 * The pin panel's Elevation row: heights from a band-made DEM read "about 2,300 m" (zone name and sea floor
 * templates unchanged); an exact height prints as it always did.
 */
import React from "react";
import { render, screen } from "@testing-library/react";
import MapPinInfoPanel from "~/components/maps/core/MapPinInfoPanel";

type Server = NonNullable<React.ComponentProps<typeof MapPinInfoPanel>["serverResult"]>;

const zone = {
  zoneId: "z",
  zoneName: "Highlands",
  elevationMin: 2000,
  elevationMax: 3000,
  elevationLabel: "2000-3000m",
  color: "#aabbcc",
};

function renderWith(extra: Partial<Server>) {
  const serverResult = {
    coordinates: { lng: 1, lat: 2 },
    elevation: zone,
    climate: null,
    country: null,
    subdivision: null,
    ...extra,
  } as Server;
  render(
    <MapPinInfoPanel
      pinPosition={{ lng: 1, lat: 2 }}
      clientResult={null}
      serverResult={serverResult}
      isServerLoading={false}
      onClose={() => undefined}
    />
  );
}

describe("MapPinInfoPanel height", () => {
  it("says about on land", () => {
    renderWith({ elevationMetres: 2300, elevationApproximate: true });
    expect(screen.getAllByText("Highlands (about 2,300 m)").length).toBeGreaterThan(0);
  });

  it("says about at sea", () => {
    renderWith({ elevation: null, elevationMetres: -4600, elevationApproximate: true });
    expect(screen.getAllByText("Sea floor (about -4,600 m)").length).toBeGreaterThan(0);
  });

  it("keeps Sea floor for a shallow sea that rounds to 0 m", () => {
    renderWith({
      elevationMetres: 0,
      elevationApproximate: true,
      elevationBelowSea: true,
    });
    expect(screen.getAllByText("Sea floor (about 0 m)").length).toBeGreaterThan(0);
  });

  it("falls back to the sign of the metres when the server does not say", () => {
    renderWith({ elevation: null, elevationMetres: -30 });
    expect(screen.getAllByText("Sea floor (-30 m)").length).toBeGreaterThan(0);
  });

  it("prints an exact height as it always did", () => {
    renderWith({ elevationMetres: 2347, elevationApproximate: false });
    expect(screen.getAllByText("Highlands (2,347 m)").length).toBeGreaterThan(0);
  });

  it("says about with no zone name", () => {
    renderWith({ elevation: null, elevationMetres: 100, elevationApproximate: true });
    expect(screen.getAllByText("about 100 m").length).toBeGreaterThan(0);
  });
});
