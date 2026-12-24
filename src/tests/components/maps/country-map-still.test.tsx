/** @jest-environment jsdom */
import { fireEvent, render, screen } from "@testing-library/react";

const mockBundle = jest.fn();
jest.mock("~/trpc/react", () => ({
  api: { countryGeo: { getCountryGeoBundle: { useQuery: () => mockBundle() } } },
}));

import { CountryMapStill } from "~/components/maps/widgets/CountryMapStill";

const outline = {
  type: "Polygon",
  coordinates: [[[10, 40], [20, 40], [20, 44], [10, 40]]], // prettier-ignore
};
const bundle = (over: object = {}) => ({
  isPending: false,
  data: {
    geometry: outline,
    boundingBox: [10, 40, 20, 44],
    displayName: "Urcea",
    fillColor: null,
    cities: [{ isNationalCapital: true, coordinates: [18, 42] }],
    ...over,
  },
});

const show = (onOpen = jest.fn()) =>
  render(<CountryMapStill countryId="c1" onOpen={onOpen} fallback={<p>live map</p>} />);

describe("CountryMapStill", () => {
  it("draws the outline and capital, and opens the live map on tap", () => {
    mockBundle.mockReturnValue(bundle());
    const onOpen = jest.fn();
    const { container } = show(onOpen);
    expect(container.querySelector("path")?.getAttribute("d")).toMatch(/^M10,-40/);
    expect(container.querySelector("circle")?.getAttribute("cy")).toBe("-42");
    fireEvent.click(screen.getByRole("button", { name: "Open the interactive map of Urcea" }));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["no outline", { geometry: null }],
    ["an outline across ±180°", { boundingBox: [-180, 40, 180, 44] }],
  ])("falls back to the live map with %s", (_name, over) => {
    mockBundle.mockReturnValue(bundle(over));
    show();
    expect(screen.getByText("live map")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
