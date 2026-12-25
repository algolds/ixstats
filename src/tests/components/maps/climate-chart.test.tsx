/** The year's chart is one image to a keyboard and a screen reader: nothing inside it takes focus. */
import React from "react";
import { render, screen } from "@testing-library/react";
import ClimateChart from "~/components/maps/core/ClimateChart";

// jsdom lays nothing out, so the chart is given a size to draw at
jest.mock("recharts", () => ({
  ...jest.requireActual("recharts"),
  ResponsiveContainer: ({
    children,
  }: {
    children: React.ReactElement<{ width: number; height: number }>;
  }) =>
    jest.requireActual<typeof React>("react").cloneElement(children, { width: 320, height: 128 }),
}));

const reading = {
  temps: [8, 9, 11, 14, 17, 21, 25, 24, 21, 17, 13, 10],
  rains: [80, 70, 60, 50, 40, 20, 10, 20, 40, 60, 80, 90],
  meanTemperature: 16,
  annualRain: 620,
};

it("draws the chart with no tab stop and no application role in the image", () => {
  render(<ClimateChart reading={reading} label="A year" />);
  const image = screen.getByRole("img", { name: "A year" });
  expect(image.querySelector("svg")).not.toBeNull();
  expect(image.querySelector('[tabindex]:not([tabindex="-1"])')).toBeNull();
  expect(image.querySelector('[role="application"]')).toBeNull();
});
