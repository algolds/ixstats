/** History's kind filter: each choice and the change-log kinds it covers. */
export const HISTORY_KIND_GROUPS = {
  borders: [
    "shape",
    "identity",
    "link",
    "request-approved",
    "nation-created",
    "nation-shape-deleted",
    "coastline",
    "area-transform",
    "split",
    "merge",
  ],
  regions: ["region", "regions-generated", "terrain-area"],
  places: [
    "city",
    "place",
    "peak",
    "river",
    "lake",
    "route",
    "pin",
    "realm-river",
    "realm-lake",
    "realm-route",
  ],
  labels: ["label", "nation-label"],
  imports: ["regions-imported"],
  snapshots: ["draft-published", "checkpoint-restored"],
} as const satisfies Record<string, readonly string[]>;

export type HistoryKindGroup = keyof typeof HISTORY_KIND_GROUPS;

export const HISTORY_KIND_LABELS: Record<HistoryKindGroup, string> = {
  borders: "Borders",
  regions: "Regions",
  places: "Places",
  labels: "Labels",
  imports: "Imports",
  snapshots: "Drafts & checkpoints",
};
