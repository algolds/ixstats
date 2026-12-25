import React from "react";
import { Button } from "~/components/ui/button";
import type { SavingButton } from "../hooks/useSubdivisionVertexEdit";

interface VertexEditingToolbarProps {
  isVertexEditing: boolean;
  /** The button whose save is on its way: it says so, and only Done can be pressed until the answer. */
  saving: SavingButton | null;
  handleSimplifyAndSave: () => void;
  handleSave: () => void;
  finishVertexEdit: () => void;
  cancelVertexEdit: () => void;
}

/** Reshaping a region: save, simplify, discard, done (rendered into the floating dock). */
export function VertexEditingToolbar({
  isVertexEditing,
  saving,
  handleSimplifyAndSave,
  handleSave,
  finishVertexEdit,
  cancelVertexEdit,
}: VertexEditingToolbarProps) {
  if (!isVertexEditing) return null;
  const isSaving = saving !== null;

  return (
    <>
      <span className="text-footnote text-label-secondary hidden md:inline">
        Drag points · click a midpoint to add one · right-click to remove
      </span>
      <Button
        variant="ghost"
        size="sm"
        onClick={handleSimplifyAndSave}
        disabled={isSaving}
        title="Simplify, fit to the border, and save"
      >
        Simplify and save
      </Button>
      <div className="order-last ml-auto flex gap-2">
        <Button variant="ghost" size="sm" onClick={cancelVertexEdit} disabled={isSaving}>
          Discard
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={handleSave}
          disabled={isSaving}
          title="Save and keep reshaping"
        >
          {saving === "save" ? "Saving" : "Save"}
        </Button>
        <Button size="sm" onClick={finishVertexEdit} title="Save and stop reshaping">
          {saving === "done" ? "Saving" : "Done"}
        </Button>
      </div>
    </>
  );
}
