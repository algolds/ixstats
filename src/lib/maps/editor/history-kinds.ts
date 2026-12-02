/** History's kind filter: each choice and the change-log kinds it covers. */
export const HISTORY_KIND_GROUPS = {
  borders: ["shape", "link", "request-approved"],
  regions: ["region", "regions-generated"],
  places: ["city", "place", "peak", "river", "lake", "route", "pin"],
  labels: ["label", "nation-label"],
  imports: ["regions-imported"],
} as const satisfies Record<string, readonly string[]>;

export type HistoryKindGroup = keyof typeof HISTORY_KIND_GROUPS;

export const HISTORY_KIND_LABELS: Record<HistoryKindGroup, string> = {
  borders: "Borders",
  regions: "Regions",
  places: "Places",
  labels: "Labels",
  imports: "Imports",
};
