/** The colour ramps of the fill overlays, low to high: the map paints with them and the legends show them. */
export type ColorStops = [number, string][];
export type ColorScale = "wealth" | "population" | "neutral" | "canon";

export const COLOR_SCALES: Record<ColorScale, ColorStops> = {
  wealth: [
    [0, "#94a3b8"], // slate (poor)
    [0.25, "#6ee7b7"], // emerald
    [0.5, "#34d399"], // emerald
    [0.75, "#fbbf24"], // amber
    [1, "#f59e0b"], // gold (wealthy)
  ],
  population: [
    [0, "#e0f2fe"], // sky-100 (sparse)
    [0.25, "#7dd3fc"], // sky-300
    [0.5, "#6366f1"], // indigo
    [0.75, "#a855f7"], // purple
    [1, "#ec4899"], // pink (dense)
  ],
  neutral: [
    [0, "#dbeafe"],
    [0.5, "#3b82f6"],
    [1, "#1e3a8a"],
  ],
  canon: [
    [0, "#fef9c3"], // yellow-100 (quiet)
    [0.25, "#fde047"], // yellow-300
    [0.5, "#f97316"], // orange-500
    [0.75, "#dc2626"], // red-600
    [1, "#7f1d1d"], // red-900 (story-dense)
  ],
};
