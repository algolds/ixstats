/** @jest-environment node */
import {
  computeThreeWayMerge,
  diffSnapshots,
  resolveThreeWayMerge,
} from "~/server/modules/maps/map-merge";
import type { RealmMapSnapshot, SnapshotLabelRow, SnapshotLayerRow } from "~/server/modules/maps/map-snapshot";

const poly = (offset = 0) => ({
  type: "Polygon",
  coordinates: [
    [
      [offset, 0],
      [offset + 1, 0],
      [offset + 1, 1],
      [offset, 1],
      [offset, 0],
    ],
  ],
});

const layer = (
  featureId: string,
  patch: Partial<SnapshotLayerRow> = {}
): SnapshotLayerRow => ({
  layerType: "political",
  featureId,
  geometry: poly(0),
  properties: { fill: "#336699" },
  countryId: `c_${featureId}`,
  displayName: featureId,
  areaSqKm: 1000,
  centroid: [0.5, 0.5],
  boundingBox: [0, 0, 1, 1],
  neighbors: [],
  isActive: true,
  ...patch,
});

const label = (sourceId: string, patch: Partial<SnapshotLabelRow> = {}): SnapshotLabelRow => ({
  sourceId,
  text: "North Sea",
  labelType: "sea",
  coordinates: [10, 20],
  fontSize: 14,
  color: "#334155",
  rotation: 0,
  letterSpacing: 0,
  fontWeight: "normal",
  fontStyle: "normal",
  opacity: 1,
  minZoom: 4,
  maxZoom: 18,
  wikiPageTitle: null,
  wikiSource: null,
  metadata: null,
  ...patch,
});

const snap = (
  layers: SnapshotLayerRow[],
  labels: SnapshotLabelRow[] = []
): RealmMapSnapshot => ({
  version: 1,
  capturedAt: "2026-12-02T00:00:00.000Z",
  layers,
  labels,
});

describe("diffSnapshots", () => {
  it("reports added, removed, and changed items with area deltas and older borders overlay", () => {
    const older = snap(
      [
        layer("alpha", { areaSqKm: 1000, geometry: poly(0) }),
        layer("removed-land", { areaSqKm: 500, geometry: poly(2) }),
      ],
      [label("l1", { text: "Old Sea" })]
    );
    const newer = snap(
      [
        layer("alpha", { areaSqKm: 1250.5, geometry: poly(0.2) }),
        layer("new-continent", { areaSqKm: 4000, geometry: poly(5) }),
      ],
      [label("l1", { text: "New Sea" })]
    );

    const diff = diffSnapshots(older, newer);
    expect(diff.counts).toEqual({ added: 1, removed: 1, changed: 2 });
    expect(diff.overlayGeoJSON.features.map((f) => f.properties?.featureId)).toEqual([
      "alpha",
      "removed-land",
    ]);

    const alpha = diff.items.find((i) => i.featureId === "alpha");
    expect(alpha).toMatchObject({ kind: "nation", status: "changed", areaDeltaSqKm: 250.5 });
    expect(diff.items.find((i) => i.featureId === "new-continent")?.status).toBe("added");
    expect(diff.items.find((i) => i.featureId === "removed-land")?.status).toBe("removed");
    expect(diff.items.find((i) => i.kind === "label")?.status).toBe("changed");
  });
});

describe("three-way merge", () => {
  it("auto-applies draft-only edits, preserves live-only edits, converges identical edits, and flags conflicts", () => {
    const base = snap(
      [
        layer("untouched-by-draft", { areaSqKm: 100 }),
        layer("draft-only", { areaSqKm: 200 }),
        layer("converged", { areaSqKm: 300 }),
        layer("conflicted", { areaSqKm: 400, geometry: poly(0) }),
      ],
      [label("lbl-conflict", { text: "Base Sea" })]
    );

    const live = snap(
      [
        layer("untouched-by-draft", { areaSqKm: 150 }), // live changed, draft didn't -> keep live
        layer("draft-only", { areaSqKm: 200 }), // untouched in live
        layer("converged", { areaSqKm: 333 }), // both changed to 333 -> no conflict
        layer("conflicted", { areaSqKm: 410, geometry: poly(1) }), // both changed differently -> conflict
      ],
      [label("lbl-conflict", { text: "Live Sea" })]
    );

    const draft = snap(
      [
        layer("untouched-by-draft", { areaSqKm: 100 }),
        layer("draft-only", { areaSqKm: 275 }),
        layer("converged", { areaSqKm: 333 }),
        layer("conflicted", { areaSqKm: 490, geometry: poly(2) }),
        layer("new-island", { areaSqKm: 80, geometry: poly(6) }),
      ],
      [label("lbl-conflict", { text: "Draft Sea" }), label("lbl-new", { text: "Draft Bay" })]
    );

    const plan = computeThreeWayMerge(base, live, draft);
    expect(plan.cleanChanges.map((c) => c.featureId).sort()).toEqual([
      "draft-only",
      "lbl-new",
      "new-island",
    ]);
    expect(plan.conflicts.map((c) => c.key).sort()).toEqual([
      "label:lbl-conflict",
      "layer:political:conflicted",
    ]);
    expect(plan.conflictGeoJSON.features.length).toBe(4); // live + draft for both conflicts

    // Unresolved conflicts must throw
    expect(() => resolveThreeWayMerge(base, live, draft, {})).toThrow(/Unresolved merge conflicts/);

    // Resolve nation -> draft, label -> live
    const merged = resolveThreeWayMerge(base, live, draft, {
      "layer:political:conflicted": "draft",
      "label:lbl-conflict": "live",
    });

    const byFeature = new Map(merged.layers.map((l) => [l.featureId, l]));
    expect(byFeature.get("untouched-by-draft")?.areaSqKm).toBe(150);
    expect(byFeature.get("draft-only")?.areaSqKm).toBe(275);
    expect(byFeature.get("converged")?.areaSqKm).toBe(333);
    expect(byFeature.get("conflicted")?.areaSqKm).toBe(490);
    expect(byFeature.get("new-island")?.areaSqKm).toBe(80);

    const byLabel = new Map(merged.labels.map((l) => [l.sourceId, l]));
    expect(byLabel.get("lbl-conflict")?.text).toBe("Live Sea");
    expect(byLabel.get("lbl-new")?.text).toBe("Draft Bay");
  });
});
