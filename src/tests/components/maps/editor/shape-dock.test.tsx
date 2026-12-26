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
    neighborGeometries: {},
    geometry: null,
    moveSharedEdges: true,
    ...patch,
  }) as BorderEditorState;

const actions = () =>
  ({ setMoveSharedEdges: jest.fn(), undo: jest.fn(), redo: jest.fn(), repair: jest.fn(), clearSplitLine: jest.fn() }) as unknown as BorderEditorActions;

const options = (state: BorderEditorState, locked: boolean, a = actions(), onExit = jest.fn()) =>
  render(
    <ShapeOptions
      state={state}
      actions={a}
      brushRadius={20}
      onBrushRadius={jest.fn()}
      brushTargetId={null}
      onBrushTarget={jest.fn()}
      sharedEdgesLocked={locked}
      onExit={onExit}
    />
  );

const extra = { regions: [], onFix: jest.fn(), onZoom: jest.fn() };

const rect = (x0: number, x1: number) => ({
  type: "Polygon" as const,
  coordinates: [[[x0, 0], [x1, 0], [x1, 1], [x0, 1], [x0, 0]]],
});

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

  it("clears the cut line and leaves shape editing", () => {
    const a = actions();
    const onExit = jest.fn();
    options(border({ mode: "split", splitLine: [[0, 0], [1, 1]] }), false, a, onExit);
    expect(screen.getByText("2 points")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear line" }));
    expect(a.clearSplitLine).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Exit shape editing" }));
    expect(onExit).toHaveBeenCalled();
  });

  it("shows no draft bar until there is something to save", () => {
    const { container } = render(
      <DraftBar state={border()} name="Caphiria" busy={false} onDiscard={jest.fn()} onSave={jest.fn()} {...extra} submitForApproval={false} />
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("names the changed shapes and saves them, or submits them for approval in the country editor", () => {
    const onSave = jest.fn();
    const dirty = border({ isDirty: true, dirtyNeighbors: { f2: { type: "Polygon", coordinates: [] } } });
    const { rerender } = render(
      <DraftBar state={dirty} name="Caphiria" busy={false} onDiscard={jest.fn()} onSave={onSave} {...extra} submitForApproval={false} />
    );
    expect(screen.getByText("Caphiria + Urcea · 2 shapes changed")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).toHaveBeenCalled();
    rerender(<DraftBar state={dirty} name="Caphiria" busy={false} onDiscard={jest.fn()} onSave={onSave} {...extra} submitForApproval />);
    expect(screen.getByRole("button", { name: "Submit for approval" })).toBeInTheDocument();
  });

  it("lists an overlap with its neighbour, offers the fix, and saves anyway", () => {
    const onFix = jest.fn();
    const overlapping = border({
      isDirty: true,
      geometry: rect(0, 1.5),
      neighborGeometries: { f2: rect(1, 2) },
    });
    render(
      <DraftBar state={overlapping} name="Caphiria" busy={false} onDiscard={jest.fn()} onSave={jest.fn()} {...extra} onFix={onFix} submitForApproval={false} />
    );
    expect(screen.getByRole("button", { name: "Overlaps Urcea" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Fix" }));
    expect(onFix).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Save anyway" })).toBeInTheDocument();
  });

  it("does not offer to submit a player's request that overlaps a neighbour", () => {
    const overlapping = border({ isDirty: true, geometry: rect(0, 1.5), neighborGeometries: { f2: rect(1, 2) } });
    render(
      <DraftBar state={overlapping} name="Caphiria" busy={false} onDiscard={jest.fn()} onSave={jest.fn()} {...extra} submitForApproval />
    );
    expect(screen.getByRole("button", { name: "Submit for approval" })).toBeDisabled();
  });
});
