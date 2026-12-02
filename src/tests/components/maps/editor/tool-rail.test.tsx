import { fireEvent, render, screen, within } from "@testing-library/react";
import { ToolRail } from "~/components/maps/editor/shell/ToolRail";
import {
  TOOL_SLOTS,
  variantsFor,
  type ToolSlotId,
  type ToolVariant,
} from "~/lib/maps/editor/tool-slots";
import { stubResizeObserver } from "~/tests/helpers/resize-observer";

beforeAll(() => {
  stubResizeObserver();
  Element.prototype.scrollIntoView = jest.fn();
});

const firstVariant = (slot: ToolSlotId): ToolVariant =>
  TOOL_SLOTS.find((s) => s.id === slot)!.variants[0]!.id;

function renderRail(overrides: { variantOf?: (slot: ToolSlotId) => ToolVariant } = {}) {
  const onSelect = jest.fn();
  const onPickVariant = jest.fn();
  render(
    <ToolRail
      active="select"
      onSelect={onSelect}
      enabled={() => true}
      variantOf={overrides.variantOf ?? firstVariant}
      variantsOf={(slot) => variantsFor(slot, "nation", true, false)}
      onPickVariant={onPickVariant}
    />
  );
  return { onSelect, onPickVariant };
}

describe("ToolRail variant flyouts", () => {
  it("opens the variants of a slot on right-click, with their shortcuts", () => {
    const { onPickVariant } = renderRail();
    const select = screen.getByRole("button", { name: /Select/ });
    fireEvent.contextMenu(select);

    const menu = screen.getByRole("menu");
    const lasso = within(menu).getByRole("menuitem", { name: /Lasso/ });
    expect(within(lasso).getByText("L")).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: /Click/ })).toBeInTheDocument();

    fireEvent.click(lasso);
    expect(onPickVariant).toHaveBeenCalledWith("select", "lasso");
  });

  it("names the button after the variant it is currently on", () => {
    renderRail({ variantOf: (slot) => (slot === "select" ? "lasso" : firstVariant(slot)) });
    expect(screen.getByRole("button", { name: "Lasso (Select)" })).toBeInTheDocument();
  });

  it("marks only slots with several variants as menus", () => {
    renderRail();
    expect(screen.getByRole("button", { name: /Select/ })).toHaveAttribute("aria-haspopup", "menu");
    expect(screen.getByRole("button", { name: /Measure/ })).not.toHaveAttribute("aria-haspopup");

    fireEvent.contextMenu(screen.getByRole("button", { name: /Measure/ }));
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("still selects the slot on a normal click", () => {
    const { onSelect, onPickVariant } = renderRail();
    fireEvent.click(screen.getByRole("button", { name: /Shape/ }));
    expect(onSelect).toHaveBeenCalledWith("shape");
    expect(onPickVariant).not.toHaveBeenCalled();
  });
});
