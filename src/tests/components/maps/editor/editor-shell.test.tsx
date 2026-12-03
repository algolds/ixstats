import { fireEvent, render, screen, within } from "@testing-library/react";
import { EditorShell } from "~/components/maps/editor/shell/EditorShell";
import { stubResizeObserver } from "~/tests/helpers/resize-observer";

beforeAll(() => {
  stubResizeObserver();
  Element.prototype.scrollIntoView = jest.fn();
});

function renderShell() {
  return render(
    <EditorShell
      topBar={null}
      rail={<button type="button">Select</button>}
      outline={<div>Outline body</div>}
      inspector={<div>Inspector body</div>}
      dock={null}
    />
  );
}

describe("EditorShell phone bar", () => {
  it("shows Outline and Details buttons that open their panels in a sheet", () => {
    renderShell();

    expect(screen.getByRole("button", { name: "Outline" })).toHaveClass("min-h-11");
    expect(screen.getByRole("button", { name: "Details" })).toHaveClass("min-h-11");

    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    const details = screen.getByRole("dialog");
    expect(within(details).getByText("Details")).toBeInTheDocument();
    expect(within(details).getByText("Inspector body")).toBeInTheDocument();
  });

  it("opens the outline in a sheet from its button", () => {
    renderShell();

    fireEvent.click(screen.getByRole("button", { name: "Outline" }));
    const outline = screen.getByRole("dialog");
    expect(within(outline).getByText("Outline body")).toBeInTheDocument();
  });
});

describe("EditorShell outline column", () => {
  it("hides the desktop outline column completely when collapsed (no second vertical strip)", () => {
    render(
      <EditorShell
        topBar={null}
        rail={<button type="button">Select</button>}
        outline={<div>Outline body</div>}
        inspector={null}
        dock={null}
        outlineCollapsed
      />
    );
    expect(screen.queryByText("Outline body")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Outline")).not.toBeInTheDocument();
  });

  it("shows the outline when it is not collapsed", () => {
    render(
      <EditorShell
        topBar={null}
        rail={null}
        outline={<div>Outline body</div>}
        inspector={null}
        dock={null}
      />
    );
    expect(screen.getByText("Outline body")).toBeInTheDocument();
  });
});
