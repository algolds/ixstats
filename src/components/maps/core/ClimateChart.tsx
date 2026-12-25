"use client";

/** A year at a place: twelve rain bars with the temperature as a line over them, and the same months as a table. */

import { Bar, CartesianGrid, ComposedChart, Line, XAxis, YAxis } from "recharts";
import { ChartContainer } from "~/components/ui/chart";
import { MONTH_NAMES, type ClimateReading } from "~/lib/maps/climate-readout";

const CONFIG = {
  temperature: { label: "Temperature (°C)", color: "var(--color-chart-2)" },
  rain: { label: "Rain (mm)", color: "var(--color-chart-1)" },
};

/** The rain axis ends on a whole hundred, so a desert's bars stay low and the ticks read as round numbers. */
const rainAxisEnd = (wettest: number): number => Math.max(1, Math.ceil(wettest / 100)) * 100;

/** Recharts' own grey is too faint on a dark panel. */
const TICK = { fill: "var(--color-label-secondary)" };

export default function ClimateChart({
  reading,
  label,
}: {
  reading: ClimateReading;
  label: string;
}) {
  const months = MONTH_NAMES.map((month, i) => ({
    month,
    temperature: reading.temps[i]!,
    rain: reading.rains[i]!,
  }));
  return (
    <div className="mt-1">
      <div role="img" aria-label={label}>
        <ChartContainer config={CONFIG} className="aspect-auto h-32 w-full tabular-nums">
          {/* Recharts makes its chart a tab stop by default; this one is an image with a table beside it */}
          <ComposedChart
            accessibilityLayer={false}
            data={months}
            margin={{ top: 6, right: 0, bottom: 0, left: 0 }}
          >
            <CartesianGrid vertical={false} />
            <XAxis
              dataKey="month"
              interval={0}
              tick={TICK}
              tickLine={false}
              axisLine={false}
              tickFormatter={(month: string) => month.charAt(0)}
            />
            <YAxis
              yAxisId="temperature"
              width={28}
              tick={TICK}
              tickLine={false}
              axisLine={false}
              allowDecimals={false}
              tickCount={4}
              domain={["auto", "auto"]}
            />
            <YAxis
              yAxisId="rain"
              orientation="right"
              width={32}
              tick={TICK}
              tickLine={false}
              axisLine={false}
              allowDecimals={false}
              tickCount={3}
              domain={[0, rainAxisEnd]}
            />
            <Bar
              yAxisId="rain"
              dataKey="rain"
              fill="var(--color-rain)"
              radius={2}
              isAnimationActive={false}
            />
            <Line
              yAxisId="temperature"
              dataKey="temperature"
              stroke="var(--color-temperature)"
              strokeWidth={2}
              dot={false}
              isAnimationActive={false}
            />
          </ComposedChart>
        </ChartContainer>
        <div className="text-caption text-label-secondary flex h-4 justify-between">
          {Object.entries(CONFIG).map(([key, series]) => (
            <span key={key} className="flex items-center gap-1">
              <span
                className="inline-block h-2 w-2 rounded-full"
                style={{ backgroundColor: series.color }}
              />
              {series.label}
            </span>
          ))}
        </div>
      </div>
      <table className="sr-only">
        <caption>Temperature and rain by month</caption>
        <thead>
          <tr>
            <th scope="col">Month</th>
            <th scope="col">Temperature</th>
            <th scope="col">Rain</th>
          </tr>
        </thead>
        <tbody>
          {months.map(({ month, temperature, rain }) => (
            <tr key={month}>
              <th scope="row">{month}</th>
              <td>{temperature} °C</td>
              <td>{rain} mm</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
