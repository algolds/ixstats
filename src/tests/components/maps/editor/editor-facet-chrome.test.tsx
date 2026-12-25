import fs from "fs";
import path from "path";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { EditorZoomControls } from "~/components/maps/editor/components/EditorZoomControls";
import { EditorShell } from "~/components/maps/editor/shell/EditorShell";
import { EditorTopBar } from "~/components/maps/editor/shell/EditorTopBar";
import { FloatingDock } from "~/components/maps/editor/shell/FloatingDock";
import { ToolRail } from "~/components/maps/editor/shell/ToolRail";
import { StudioCountryCard } from "~/components/maps/studio/StudioCountryCard";
import { StudioInspector } from "~/components/maps/studio/StudioInspector";
import { StudioPhoneNotice } from "~/components/maps/studio/StudioPhoneNotice";
import { StudioRail } from "~/components/maps/studio/StudioRail";
import { StudioTopBar } from "~/components/maps/studio/StudioTopBar";
import { renderTab } from "~/tests/helpers/studio-tab-fixtures";

jest.mock("~/trpc/react", () => jest.requireActual("~/tests/helpers/fake-studio-trpc"));
jest.mock("~/components/ui/value-select", () =>
  jest.requireActual("~/tests/helpers/native-value-select")
);

beforeAll(() => {
  if (!globalThis.ResizeObserver) {
    globalThis.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
});

describe("Map Editor & World Studio subtle Facet chrome", () => {
  it("defines facet-chrome-subtle in layers.css with vibrant secondary ink and opaque accessibility fallbacks", () => {
    const css = fs.readFileSync(path.join(process.cwd(), "src/styles/facet/layers.css"), "utf8");
    const start = css.indexOf("@utility facet-chrome-subtle");
    expect(start).toBeGreaterThan(-1);
    const rest = css.slice(start + 1);
    const nextUtility = rest.indexOf("@utility ");
    const block = nextUtility === -1 ? css.slice(start) : css.slice(start, start + 1 + nextUtility);

    expect(block).toContain("--color-label-secondary: var(--color-label-vibrant-secondary)");
    expect(block).toContain("color-mix(in srgb, var(--color-surface) 78%, transparent)");
    expect(block).toContain("blur(12px) saturate(125%)");
    expect(block).toMatch(
      /@variant\s+transparency-reduced\s*\{[^}]*background-color:\s*var\(--color-surface\)[^}]*backdrop-filter:\s*none/s
    );
    expect(block).toMatch(
      /@variant\s+contrast-more\s*\{[^}]*background-color:\s*var\(--color-surface\)[^}]*border-color:\s*var\(--color-separator-opaque\)[^}]*backdrop-filter:\s*none/s
    );
  });

  it("renders the Map Editor top bar, tool rail, outline, inspector, dock and zoom controls on facet-chrome-subtle", () => {
    const zoomIn = jest.fn();
    const zoomOut = jest.fn();
    const fakeMap = { zoomIn, zoomOut } as unknown as MapLibreMap;
    const onSelect = jest.fn();
    const history = { canUndo: true, canRedo: false, onUndo: jest.fn(), onRedo: jest.fn() };

    const { unmount } = render(
      <div data-app="maps">
        <EditorShell
          phonePanel={null}
          onPhonePanelChange={jest.fn()}
          topBar={
            <EditorTopBar title="Ostrava" onDone={jest.fn()} history={history} status="saved" />
          }
          rail={
            <ToolRail
              active="place"
              onSelect={onSelect}
              enabled={(slot) => slot !== "shape"}
              variantOf={() => "click"}
              variantsOf={() => []}
              onPickVariant={jest.fn()}
            />
          }
          outline={<div>Outline body</div>}
          inspector={<div>Inspector body</div>}
          dock={
            <FloatingDock>
              <span>Brush size</span>
            </FloatingDock>
          }
        />
        <EditorZoomControls map={fakeMap} />
      </div>
    );

    for (const name of ["Tools", "Outline", "Inspector", "Tool options"]) {
      const region = screen.getByLabelText(name);
      expect(region).toHaveAttribute("data-layer", "chrome");
      expect(region.className).toContain("facet-chrome-subtle");
    }
    expect(screen.getByRole("heading", { name: "Ostrava" })).toBeInTheDocument();
    expect(screen.getByText("Saved")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Redo" })).toBeDisabled();

    // Over the panels after it, whose glass would cover the search results that open from the bar
    const topBar = screen.getByRole("heading", { name: "Ostrava" }).closest("[data-layer=chrome]");
    expect(topBar).toHaveClass("relative", "z-chrome");

    // The rail renders on desktop and in the phone bar, so query the desktop toolbar.
    const tools = within(screen.getByRole("toolbar", { name: "Tools" }));
    const place = tools.getByRole("button", { name: "Place" });
    expect(place).toHaveAttribute("aria-pressed", "true");
    expect(place).toHaveAttribute("aria-keyshortcuts", "C");
    expect(tools.getByRole("button", { name: "Shape" })).toBeDisabled();
    fireEvent.click(tools.getByRole("button", { name: "Draw region" }));
    expect(onSelect).toHaveBeenCalledWith("region");

    const zoomGroup = screen.getByRole("group", { name: "Map zoom" });
    expect(zoomGroup).toHaveAttribute("data-layer", "chrome");
    expect(zoomGroup.className).toContain("facet-chrome-subtle");
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    expect(zoomIn).toHaveBeenCalledTimes(1);
    expect(zoomOut).toHaveBeenCalledTimes(1);

    unmount();
  });

  it("hides the floating dock while nothing is in it", () => {
    render(<FloatingDock />);
    const dock = screen.getByRole("toolbar", { name: "Tool options" });
    expect(dock).toBeEmptyDOMElement();
    expect(dock.className).toContain("empty:hidden");
  });

  it("ignores panel layouts saved by the old docking editor", () => {
    localStorage.setItem("ixworld-editor-panels-config-v4", "{not json");
    localStorage.setItem("ixworld-editor-panel-size-width", "9999");
    expect(() =>
      render(
        <EditorShell
          phonePanel={null}
          onPhonePanelChange={jest.fn()}
          topBar={null}
          rail={null}
          outline={null}
          inspector={null}
          dock={null}
        />
      )
    ).not.toThrow();
  });

  it("renders World Studio top bar, rail, inspector, country card, and phone notice in Maps-tinted subtle chrome", () => {
    const { container, unmount } = renderTab(
      <div data-app="maps">
        <StudioTopBar />
        <StudioRail />
        <StudioInspector />
        <StudioCountryCard
          slot={{
            key: "slot_1",
            name: "Valenholm",
            colour: "#3b82f6",
            cells: 420,
            areaKm2: 125_000,
            population: 8_400_000,
            gdpPerCapita: 41_200,
          }}
          onClose={jest.fn()}
        />
      </div>
    );

    const header = container.querySelector("header");
    expect(header).toHaveAttribute("data-layer", "chrome");
    expect(header?.className).toContain("facet-chrome-subtle");

    const rail = screen.getByRole("region", { name: "Parameters" });
    expect(rail).toHaveAttribute("data-layer", "chrome");
    expect(rail.className).toContain("facet-chrome-subtle");

    const inspector = container.querySelector("aside");
    expect(inspector).toHaveAttribute("data-layer", "chrome");
    expect(inspector?.className).toContain("facet-chrome-subtle");

    const countryCard = screen.getByRole("region", { name: "Valenholm" });
    expect(countryCard).toHaveAttribute("data-layer", "chrome");
    expect(countryCard.className).toContain("facet-chrome-subtle");

    unmount();

    const phone = render(<StudioPhoneNotice />);
    expect(phone.container.firstElementChild).toHaveAttribute("data-app", "maps");
    phone.unmount();
  });
});
