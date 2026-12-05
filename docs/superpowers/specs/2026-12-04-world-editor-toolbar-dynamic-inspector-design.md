# World Editor Toolbar & Dynamic Right Sidebar Design

**Date:** 2026-12-04  
**Status:** Approved & Executing  
**Scope:** World Editor (`src/lib/maps/editor/tool-slots.ts`, `src/components/maps/editor/shell/`, `src/components/maps/editor/building/`, `src/components/maps/editor/inspector/`, `src/components/maps/editor/MapEditorOverlay.tsx`)

---

## 1. Goals

1. Promote core world-building tools (`New Nation`, `New Continent`, `Coastline`, `Terrain`, `Transform`, and realm-level `Water & routes`) onto the main World Editor tool rail alongside existing selection, shaping, region, placement, and measure tools.
2. Replace the modal `WorldBuildingSheet` workflow on desktop with a live, **context-sensitive right sidebar** (`InspectorPanel`) that dynamically adapts to the active tool, active trace overlay, interior placement, shape sub-tool, focused item, selection, or realm overview — while keeping the canvas drawing/transform engine live simultaneously.
3. Keep the bottom floating dock strictly a slim canvas HUD (live measurement/warning readout, Snap/Grid, Undo/Clear/Save/Cancel/Apply) with zero control duplication against the right sidebar.

---

## 2. Architecture

### 2.1 7-Slot Tool Rail (`src/lib/maps/editor/tool-slots.ts`)

| Slot | Shortcut | Variants (Direct Key) | World Mode Rules |
|---|---|---|---|
| `select` | `V` | `click`, `lasso` (`L`) | Always enabled |
| `build` *(World Mode only)* | `A` | `nation`, `continent` (`D`), `coastline` (`S`), `terrain` (`Q`) | Requires `canEdit`; `continent`, `coastline`, `terrain` require `map_coastline` |
| `shape` | `E` | `reshape`, `split` (`X`), `merge` (`M`), `brush` (`B`), `trace` (`T`), `transform` (`F`) | Enabled when nation/region selected, OR in World Mode with `canEdit` (for `transform`) |
| `region` | `R` | `draw` | Enabled when a live nation is selected |
| `place` | `C` | `city`, `place` (`P`), `peak` (`K`), `label` (`N`) | At realm level: `label` only; inside a live nation: all 4 |
| `water` | `W` | `river`, `lake` (`I`), `route` (`O`) | Inside a live nation: nation water/routes; at realm level (no nation): realm water/routes via drawing engine |
| `measure` | `U` | `ruler` | Always enabled |

- Country Editor hides `build` and `transform` automatically (`isCountryEditor: true`).
- All slot and variant shortcuts are unique and clash-free with `G` (Grid), `H` (Gaps), and `?` (Shortcuts).

### 2.2 Mutual-Exclusion Tool Handoffs (`useToolRail.ts`)

- Picking any `build` variant or realm-level `water` variant confirms unsaved shape drafts (`confirmDropDraft`), exits `border_edit`, cancels any active `Transform` overlay or interior `add-*` mode, clears `selectedFeature`, immediately arms `useDrawingEngine` for that tool, and focuses its live controls in the right sidebar.
- Picking `shape → transform` confirms unsaved border edits, cancels any active sketch, and immediately starts `useTransformOverlay` (pre-targeting the selected nation if present).
- Picking `select` (`V`) or pressing `Escape` cleanly cancels any active sketch or Transform overlay.

### 2.3 Dynamic Right Sidebar Priority (`InspectorPanel.tsx`)

Resolved via pure `resolveInspectorContext(...)` in strict priority order:

1. **Active World-Building Tool (`BuildingInspector`)**: `nation`, `continent`, `coastline`, `terrain`, `transform`, or realm `water` — live controls rendered alongside an active canvas (`engineActive = !!sketchTarget`).
2. **Trace Image Focus (`TraceImageInspector`)**: opened from `···` menu, `WorldOverviewInspector`, or the persistent active-trace chip; includes Back navigation.
3. **Active Interior Placement (`PlacementInspector`)**: adding a region, city, POI, peak, or nation river/lake/route.
4. **Active Shape Tool (`ShapeToolInspector`)**: when `border_edit` or region reshape/split is active; provides a **Tool | Nation** (or **Tool | Region**) segmented toggle defaulting to active tool parameters (Reshape shared-edge & smoothing/simplify/repair, Brush radius & target nation, Split cut status, Merge target list, Trace layer picker).
5. **Explicit Focus**: `HydrologyInspector`, `RequestInspector`, `RealmLabelInspector`.
6. **Selection**: `MultiSelectionInspector`, `FeatureInspector`, `NationInspector`, `CountryInspector`.
7. **Empty Canvas (`WorldOverviewInspector`)**: realm stats (nations, unclaimed slots), active Trace Image chip (when loaded), and one-click quick-start buttons for world-building tools.

### 2.4 Slim Bottom Canvas HUD

- **Sketch HUD** (`EditorBuildingHost.tsx`): tool label, live pts/area/length or warning badge, `Snap` toggle, `Undo`, `Clear`, `Cancel`, and `Apply` (triggers active sidebar panel's submit handler via ref so validation runs inline).
- **Transform HUD** (`TransformBar.tsx`): live dx/dy, angle, scale, Undo, Reset, Cancel, Apply; targets & numeric controls stay synced with `TransformAreaTab` in the right sidebar.
- **Shape HUD** (`EditorDockSlot.tsx`): `DraftBar` (dirty count, issues + `Fix automatically`, `Discard`, `Save`) + `Snap` / `Grid` switches; `ShapeOptions` controls move to `ShapeToolInspector`.

---

## 3. Verification

- `src/tests/lib/maps/editor/tool-slots.test.ts` — 7-slot model, zero shortcut clashes, power gating, context-aware `water`.
- `src/tests/components/maps/editor/batch3-building.test.tsx` — docked `BuildingInspector` flows.
- `src/tests/components/maps/editor/dynamic-inspector.test.tsx` — priority resolver, immediate canvas arming, `ShapeToolInspector` & `WorldOverviewInspector`, and fail-closed power gating.
- Full verification gates: `oxlint`, `typecheck:server`, `typecheck:ui`, `typecheck:tests`, `check:compiler`, `docs:check`, `audit:arch`, and `bun run test:maps`.
