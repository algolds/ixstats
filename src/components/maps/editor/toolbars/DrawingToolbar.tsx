import React from "react";
import { Button } from "~/components/ui/button";

interface DrawingToolbarProps {
  drawVertices: [number, number][];
  undoLastVertex: () => void;
  clearDraw: () => void;
  saveDraw: () => void;
  canSaveDraw: boolean;
}

/** Drawing a region or lake: points so far, undo, clear and finish (rendered into the floating dock). */
export function DrawingToolbar({
  drawVertices,
  undoLastVertex,
  clearDraw,
  saveDraw,
  canSaveDraw,
}: DrawingToolbarProps) {
  if (drawVertices.length === 0) return null;

  return (
    <>
      <span className="text-footnote text-label-secondary tabular-nums">
        {drawVertices.length} {drawVertices.length === 1 ? "point" : "points"}
      </span>
      <Button variant="ghost" size="sm" onClick={undoLastVertex}>
        Undo point
      </Button>
      <Button variant="ghost" size="sm" onClick={clearDraw}>
        Clear
      </Button>
      <Button size="sm" className="order-last ml-auto" onClick={saveDraw} disabled={!canSaveDraw}>
        Finish shape
      </Button>
    </>
  );
}
