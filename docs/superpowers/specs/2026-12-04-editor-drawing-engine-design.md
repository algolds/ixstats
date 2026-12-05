# Map editor drawing engine (design, 2026-12-04)

The owner's rulings from the 2026-12-04 audit of drawing in the map editor. One pointer engine draws and reshapes every shape the editor builds.

## Problems this replaces

`useWorldSketchOverlay` drew every world-building shape: continents, coastline cut/island/grow, nation borders, lakes, rivers, routes and terrain areas.

- **Click-only, no feedback.** There was no line to the cursor, no closing on the first point and no readout.
- **No point editing.** You could only undo the last point, and the sheet covered the map once a shape was finished.
- **Double-click zoomed the map.** Double-click zoom stayed on everywhere in the editor.
- **No snapping or tracing,** though the region tool had both.
- **Broke at the seam.** A shape drawn across ±180° closed the long way round.
- **Four interaction models:** world sketch, region draw, vertex edit and route edit.

## Behaviour

### Drawing
- **Click** places a point. A dashed line runs from the last point to the cursor.
- **Freehand:** press and drag on the map past 4 px to draw. The stroke is simplified in screen space (Douglas–Peucker, 2.5 px) when you release.
- **Finishing:**
  - Click the first point; it shows a close cursor when the shape can close.
  - Or double-click, or press Enter.
  - Double-click zoom is off while drawing. Lines finish on double-click or Enter.
- **Panning:** map drag-pan is off while drawing. Space-drag pans, and right-drag still rotates.
- **Shift** locks the next edge to 15° steps, measured on screen.

### Editing a finished shape
Before Apply, the shape stays on the map:
- Drag a point to move it.
- Click an edge midpoint to insert a point there, then drag it.
- Delete removes the hovered point. Alt-click removes the clicked point.
- **Polygon box:** drag inside the shape to move it, drag a corner handle to scale it about the centre, and drag the handle above the box to rotate it. Moves and rotations are applied in a local plane with the longitude scaled by cos(latitude), so a shape keeps its form.

### Keys
- **Enter:** finish.
- **Backspace / Ctrl+Z:** remove the last point while drawing.
- **Delete:** remove the hovered point.
- **Esc** steps back:
  1. drops an in-progress drag, returning the point;
  2. else returns a finished shape to drawing;
  3. else cancels the sketch.

### Readout and cursors
- **A chip by the cursor** shows the shape's area, scaled to the realm's planet radius, and the length of the edge being drawn. A line shows its length.
- **Cursors:**
  - crosshair to place a point;
  - pointer over a point or midpoint;
  - move inside a finished shape;
  - copy over the first point when the shape can close;
  - resize and rotate over the box handles.
- **Warnings:** a self-crossing shape draws red and the bar says so. The land warnings (a continent touching claimed land, a nation border running into the sea) come with snapping in step 2.

### Bar and sheet
- **While drawing,** the bar shows the label, the readout, Undo point, Finish and Cancel.
- **Once finished,** it shows Options… (opens the tool's sheet tab), Apply and Cancel.
- **Apply** opens the tool's tab and runs its action at once when the form is complete; the Continent creator runs its preview. When something is missing, the tab stays open to show what.

### The ±180° seam
- While drawing, each point is unwrapped next to the one before it, so a shape crosses the seam continuously.
- When saved, the shape is shifted to sit inside ±180° where it can.
- An area that still straddles the seam is split into a MultiPolygon at ±180°. Every area tool accepts that.
- A line that straddles the seam is refused with a message.

### "New continent here"
It drops an irregular blob of 14 points: a seeded radius jitter of ±25% around the click. The blob uses the same handles, and the size slider stays.

### Input
Mouse first. It is built on MapLibre's mouse events, which a pen also produces. There are no touch gestures; shape editing on phones stays a non-goal.

## Steps

1. **Engine and world sketches** (this step):
   - pure sketch model `src/lib/maps/editor/drawing/`;
   - `useDrawingEngine` replaces `useWorldSketchOverlay`;
   - bar with Apply; seam-safe save; blob quick area.
2. **Snapping:**
   - snap to coastline, borders and rivers, with an indicator;
   - trace along the coast between clicks;
   - Alt or Ctrl places freely;
   - clip nations to land; land warnings;
   - rivers nudged downhill along the stored drainage.
   - *As built:*
     - Points snap within 10 px to the coast (land outlines), nation borders and rivers. A river being drawn also snaps to the stored drainage lines in view (`geoEditor.drainageLines`), so it runs down the valleys.
     - A ring marks the snap point and the chip names what it is on. Snapping covers placing a point and dragging a point or midpoint; it skips freehand strokes and moving the whole shape.
     - Alt, Ctrl or Cmd places a point freely; the editor's global snap setting also switches it off.
     - A snapped click on the same line as the previous point inserts the line between them: the coast for areas, the drainage for rivers. The run is capped at 500 points.
     - `createNationShape` cuts the border at the coast on the server and refuses a border drawn wholly at sea. A realm with no land keeps the shape as drawn.
     - The bar warns, without blocking Apply, when a finished nation border has a point at sea, or a new-continent area overlaps a claimed nation.
     - Traced river points keep the order they were clicked in; drawing upstream gives a river that runs uphill.
3. **Regions and lakes:**
   - region and lake drawing moves onto the engine, and `useSubdivisionDraw` is retired;
   - vertex edit and route edit adopt the engine's keys and cursors.
   - *As built:*
     - **Region and lake drawing:** `useRegionDraw` replaces `useSubdivisionDraw` and runs on the engine: click or freehand, close, edit and Enter to save.
       - Points snap to the nation's and regions' borders first, then the visible background layers, then the guides. Clicks trace rivers, lake shores and coasts.
       - The overlap with other regions shows in red, and the shape is saved clipped to the nation.
       - The toolbar's Finish shape saves from either phase.
     - **Interior line drawing (routes, rivers, split lines):** `useInteriorLineDraw` moves `add-route`, `add-river`, and `split-subdivision` onto `useDrawingEngine` (`kind: "line"`, `passWhenEmpty: true`) in both `EditorMap` and `InteriorMapBridge`, unifying snapping (markers, borders, rivers, guides), freehand, rubber-banding, midpoint insertion, waypoint dragging, and `Enter` / `Esc` / `Ctrl+Z`.
     - **Shared overlay primitives:** `src/components/maps/editor/hooks/overlay-primitives.ts` shares MapLibre box handles, seam unwrapping, readout chip, double-click zoom suspension, `styledata` re-entry guard, and modal keyboard guards across `useDrawingEngine` and `useTransformOverlay`.
     - **Esc and Ctrl+Z with nothing drawn:** they go on to the editor, through the engine's `passWhenEmpty` option. Esc leaves the tool and Ctrl+Z undoes a saved edit. The editor's Ctrl+Z deferral for drawing modes is gone.
     - **Vertex edit:** Alt-click removes a point. Alt, Ctrl or Cmd drags without snapping. Points and midpoints show the pointer cursor.
     - **Route edit:**
       - Alt-click removes a point, and Delete or Backspace removes the hovered point.
       - Points and midpoints show the pointer cursor.
       - Esc during a drag drops only the drag; a second Esc leaves the tool.
4. **Transform:** select nations on the map, a ghost with move/rotate/scale handles, and live number fields.
   - *As built:*
     - **Pure model:** `src/lib/maps/editor/drawing/transform.ts` mirrors `transformSelectedNations` (shared centroid pivot, `cos(pivotLat)`-scaled tangent-plane move/rotate/scale, ±85° latitude bounds check, neighbor overlap check, draft parsing/formatting, and screen-box hit-testing).
     - **On-map selection & ghost:** `useTransformOverlay` mounts the selected-nation outline, live transformed ghost, dashed box, pivot dot, four corner scale handles, and top rotate handle.
       - Click any nation on the map to toggle it in or out of the selection; drags on empty map keep normal map panning, and Space-drag pans anywhere.
       - Drag inside the ghost to move (Shift locks E/W or N/S), drag a corner handle to scale (`25%–400%`, Shift snaps to 5% steps), or drag the top handle to rotate (Shift snaps to 15° steps).
       - Keys: Esc drops an active drag, then resets a non-identity transform, then exits Transform; Enter applies; Ctrl/Cmd+Z undoes the last selection or drag step without touching saved map history.
     - **Live number fields & entry points:** `TransformBar` renders live E/W °, N/S °, Rotate ° and Scale % inputs that tick smoothly during drags (subscribed through a local channel so the editor shell does not re-render) and immediately repaint the ghost when edited directly. Shared state stays in sync with `TransformAreaTab` (`Options…`), which also exposes `Select & drag on map`, `Move underlying land and terrain`, and `Allow overlapping neighbour nations`. The `⋯` menu also offers `Transform nations…` to start directly on the map.
