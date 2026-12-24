/** @jest-environment jsdom */
import "@testing-library/jest-dom";
import { fireEvent, render, screen } from "@testing-library/react";
import { MapCardFrame } from "~/components/maps/core/MapCardFrame";

let mockIsMobile = false;
jest.mock("~/hooks/useIsMobile", () => ({ useIsMobile: () => mockIsMobile }));

function renderFrame(handlers: Record<string, () => void> = {}) {
  return render(
    <div {...handlers}>
      <MapCardFrame label="City details" onClose={() => {}}>
        <p>Urcea</p>
      </MapCardFrame>
    </div>
  );
}

describe("MapCardFrame", () => {
  beforeEach(() => {
    mockIsMobile = false;
  });

  it("is one labelled region, not a sheet, on desktop", () => {
    renderFrame();

    expect(screen.getAllByRole("complementary")).toHaveLength(1);
    expect(screen.getByRole("complementary", { name: "City details" })).toHaveTextContent("Urcea");
    expect(screen.queryByRole("button", { name: "Close details" })).not.toBeInTheDocument();
  });

  it("is a snap sheet with the same label on phones", () => {
    mockIsMobile = true;
    renderFrame();

    expect(screen.getByRole("region", { name: "City details" })).toHaveTextContent("Urcea");
    expect(screen.getByRole("button", { name: "Close details" })).toBeInTheDocument();
    expect(screen.queryByRole("complementary")).not.toBeInTheDocument();
  });

  it("keeps pointer events from the map", () => {
    const onPointerDown = jest.fn();
    const onMouseDown = jest.fn();
    const onTouchStart = jest.fn();
    renderFrame({ onPointerDown, onMouseDown, onTouchStart });
    const inside = screen.getByText("Urcea");

    fireEvent.pointerDown(inside);
    fireEvent.mouseDown(inside);
    fireEvent.touchStart(inside);

    expect(onPointerDown).not.toHaveBeenCalled();
    expect(onMouseDown).not.toHaveBeenCalled();
    expect(onTouchStart).not.toHaveBeenCalled();
  });
});
