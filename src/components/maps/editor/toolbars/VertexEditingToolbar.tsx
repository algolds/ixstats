import React from "react";
import { Button } from "~/components/ui/button";

interface VertexEditingToolbarProps {
  isVertexEditing: boolean;
  handleSimplifyAndSave: () => void;
  handleSave: () => void;
  finishVertexEdit: () => void;
  cancelVertexEdit: () => void;
}

/** Reshaping a region: save, simplify, discard, done (rendered into the floating dock). */
export function VertexEditingToolbar({
  isVertexEditing,
  handleSimplifyAndSave,
  handleSave,
  finishVertexEdit,
  cancelVertexEdit,
}: VertexEditingToolbarProps) {
  if (!isVertexEditing) return null;

  return (
    <>
      <span className="text-footnote text-label-secondary hidden md:inline">
        Drag points · click a midpoint to add one · right-click to remove
      </span>
      <Button variant="ghost" size="sm" onClick={handleSimplifyAndSave} title="Simplify, fit to the border, and save">
        Simplify and save
      </Button>
      <div className="order-last ml-auto flex gap-2">
        <Button variant="ghost" size="sm" onClick={cancelVertexEdit}>
          Discard
        </Button>
        <Button variant="outline" size="sm" onClick={handleSave} title="Save and keep reshaping">
          Save
        </Button>
        <Button size="sm" onClick={finishVertexEdit} title="Save and stop reshaping">
          Done
        </Button>
      </div>
    </>
  );
}
