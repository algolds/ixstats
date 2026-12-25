/** @jest-environment jsdom */
import { render, screen } from "@testing-library/react";
import { VertexEditingToolbar } from "~/components/maps/editor/toolbars/VertexEditingToolbar";

describe("the reshape toolbar", () => {
  it.each([
    [null, ["Simplify and save", "Discard", "Save", "Done"], []],
    [
      "save",
      ["Simplify and save", "Discard", "Saving", "Done"],
      ["Simplify and save", "Discard", "Saving"],
    ],
    [
      "done",
      ["Simplify and save", "Discard", "Save", "Saving"],
      ["Simplify and save", "Discard", "Save"],
    ],
  ] as const)("while saving is %s", (saving, labels, disabled) => {
    const press = jest.fn();
    render(
      <VertexEditingToolbar
        isVertexEditing
        saving={saving}
        handleSimplifyAndSave={press}
        handleSave={press}
        finishVertexEdit={press}
        cancelVertexEdit={press}
      />
    );
    const buttons = screen.getAllByRole<HTMLButtonElement>("button");
    expect(buttons.map((b) => b.textContent)).toEqual(labels);
    expect(buttons.filter((b) => b.disabled).map((b) => b.textContent)).toEqual(disabled);
  });
});
