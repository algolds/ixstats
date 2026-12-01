import { fireEvent, render, screen } from "@testing-library/react";
import type { BorderEditorActions, BorderEditorState } from "~/hooks/useBorderEditor";
import { DraftBar, ShapeOptions } from "~/components/maps/editor/shell/ShapeDock";
import { stubResizeObserver } from "~/tests/helpers/resize-observer";

beforeAll(stubResizeObserver);

const border = (patch: Partial<BorderEditorState> = {}) =>
  ({
    mode: "vertex_edit",
    isDirty: false,
    splitLine: [],
    mergeTargets: [],
    neighbors: [{ featureId: "f2", displayName: "Urcea" }],
    dirtyNeighbors: {},
    moveSharedEdges: true,
    ...patch,
  }) as BorderEditorState;

const actions = () =>
  ({ setMoveSharedEdges: jest.fn(), undo: jest.fn(), redo: jest.fn(), repair: jest.fn() }) as unknown as BorderEditorActions;

const options = (state: BorderEditorState, locked: boolean, a = actions()) =>
  render(
    <ShapeOptions
      state={state}
      actions={a}
      brushRadius={20}
      onBrushRadius={jest.fn()}
      brushTargetId={null}
      onBrushTarget={jest.fn()}
      sharedEdgesLocked={locked}
    />
  );

describe("shape dock", () => {
  it("lets realm admins turn off moving shared edges", () => {
    const a = actions();
    options(border(), false, a);
    const toggle = screen.getByRole("switch", { name: "Move shared edges" });
    expect(toggle).toBeChecked();
    fireEvent.click(toggle);
    expect(a.setMoveSharedEdges).toHaveBeenCalledWith(false);
  });

  it("keeps shared edges off and locked for players", () => {
    options(border(), true);
    const toggle = screen.getByRole("switch", { name: "Move shared edges" });
    expect(toggle).not.toBeChecked();
    expect(toggle).toBeDisabled();
  });

  it("shows no draft bar until there is something to save", () => {
    const { container } = render(
      <DraftBar state={border()} name="Caphiria" busy={false} onDiscard={jest.fn()} onSave={jest.fn()} submitForApproval={false} />
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("names the changed shapes and saves them, or submits them for approval in the country editor", () => {
    const onSave = jest.fn();
    const dirty = border({ isDirty: true, dirtyNeighbors: { f2: { type: "Polygon", coordinates: [] } } });
    const { rerender } = render(
      <DraftBar state={dirty} name="Caphiria" busy={false} onDiscard={jest.fn()} onSave={onSave} submitForApproval={false} />
    );
    expect(screen.getByText("Caphiria + Urcea · 2 shapes changed")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).toHaveBeenCalled();
    rerender(<DraftBar state={dirty} name="Caphiria" busy={false} onDiscard={jest.fn()} onSave={onSave} submitForApproval />);
    expect(screen.getByRole("button", { name: "Submit for approval" })).toBeInTheDocument();
  });
});
