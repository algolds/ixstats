/**
 * @jest-environment jsdom
 */
import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { DEFAULT_REALM_STYLES } from "~/lib/maps/realm-map-styles";
import { RealmMapEmbed } from "~/components/wiki-os/reader/RealmMapEmbed";
import { readPortalTargets } from "~/components/wiki-os/reader/placeholder-dom";
import { NationAutoMaps } from "~/components/maps/widgets/NationAutoMaps";
import { MapOutputSheet } from "~/components/maps/editor/output/MapOutputSheet";

const mockSaveStyle = jest.fn();
const mockSetDefault = jest.fn();
const mockDeleteStyle = jest.fn();
const mockInvalidate = jest.fn();

jest.mock("~/hooks/useNotify", () => ({
  useNotify: () => ({
    success: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
  }),
}));

jest.mock("~/trpc/react", () => ({
  api: {
    useUtils: () => ({
      geoEditor: { listMapStyles: { invalidate: mockInvalidate } },
      realms: { map: { display: { invalidate: mockInvalidate } } },
    }),
    geoEditor: {
      listMapStyles: {
        useQuery: () => ({
          data: {
            realmId: "r-aurelia",
            realmSlug: "aurelia",
            realmName: "Aurelia",
            mapVersion: 12,
            defaultStyleId: "political",
            styles: [...DEFAULT_REALM_STYLES],
          },
        }),
      },
      saveMapStyle: {
        useMutation: () => ({ mutate: mockSaveStyle, isPending: false }),
      },
      setDefaultMapStyle: {
        useMutation: () => ({ mutate: mockSetDefault, isPending: false }),
      },
      deleteMapStyle: {
        useMutation: () => ({ mutate: mockDeleteStyle, isPending: false }),
      },
    },
  },
}));

describe("Batch 4 WikiOS live embeds & placeholder parsing", () => {
  it("renders interactive WikiOS embeds as a live /maps iframe", () => {
    render(
      <RealmMapEmbed
        realm="aurelia"
        mode="interactive"
        style="physical"
        title="Aurelia Atlas"
        height={420}
      />
    );
    const frame = screen.getByTitle("Aurelia Atlas — interactive map");
    expect(frame.tagName).toBe("IFRAME");
    expect(frame).toHaveAttribute(
      "src",
      expect.stringContaining("/maps?realm=aurelia&style=physical&embed=true&controls=true")
    );
  });

  it("renders static WikiOS embeds as an always-current permanent render image", () => {
    render(
      <RealmMapEmbed
        realm="aurelia"
        mode="static"
        style="political"
        template="wiki-banner"
        title="Aurelia Banner"
      />
    );
    const img = screen.getByAltText("Aurelia Banner");
    expect(img.tagName).toBe("IMG");
    expect(img).toHaveAttribute(
      "src",
      expect.stringContaining("/api/map-render/aurelia?style=political&template=wiki-banner&format=png")
    );
  });

  it("detects .wikios-realm-map-placeholder nodes on IxWiki articles", () => {
    const container = document.createElement("div");
    container.innerHTML = `
      <div class="wikios-realm-map-placeholder" data-realm="aurelia" data-mode="interactive" data-style="physical" data-title="Live Map"></div>
      <div class="wikios-realm-map-placeholder" data-realm="aurelia" data-mode="static" data-template="poster"></div>
    `;
    const targets = readPortalTargets(container, "ixwiki");
    const mapTargets = targets.filter((t) => t.type === "realm-map");
    expect(mapTargets).toHaveLength(2);
    expect(mapTargets[0]?.data).toMatchObject({
      realm: "aurelia",
      mode: "interactive",
      style: "physical",
      title: "Live Map",
    });
    expect(mapTargets[1]?.data).toMatchObject({
      realm: "aurelia",
      mode: "static",
      template: "poster",
    });

    // External wikis never mount IxStates live embeds
    expect(readPortalTargets(container, "wikipedia" as never)).toEqual([]);
  });
});

describe("Batch 4 automatic nation locator & detail maps widget", () => {
  it("switches between locator and detail maps with version-keyed render URLs", () => {
    render(<NationAutoMaps countryId="c-solaria" />);
    const locatorImg = screen.getByAltText("Automatic nation locator map");
    expect(locatorImg).toHaveAttribute(
      "src",
      expect.stringContaining("/api/map-render/aurelia/nation/c-solaria?kind=locator&format=png&v=12")
    );

    const detailTab = screen.getByRole("radio", { name: "Detail map" });
    fireEvent.click(detailTab);

    const detailImg = screen.getByAltText("Automatic nation detail map");
    expect(detailImg).toHaveAttribute(
      "src",
      expect.stringContaining("/api/map-render/aurelia/nation/c-solaria?kind=detail&format=png&v=12")
    );
  });
});

describe("Batch 4 MapOutputSheet (Styles, Print Export, Embed & URLs)", () => {
  beforeEach(() => {
    mockSaveStyle.mockClear();
    mockSetDefault.mockClear();
  });

  it("lists saved styles, allows setting realm default, and creating a custom style", () => {
    render(
      <MapOutputSheet
        open
        onOpenChange={jest.fn()}
        initialTab="styles"
        realm="aurelia"
        canEdit
        getCurrentBBox={() => [-10, -10, 20, 20]}
      />
    );
    expect(screen.getByText("Political")).toBeInTheDocument();
    expect(screen.getByText("Physical")).toBeInTheDocument();
    expect(screen.getByText("Regional")).toBeInTheDocument();

    // Set Physical as default
    const defaultButtons = screen.getAllByRole("button", { name: "Default" });
    fireEvent.click(defaultButtons[0]!);
    expect(mockSetDefault).toHaveBeenCalledWith({ realm: "aurelia", styleId: "physical" });

    // Create a custom style
    fireEvent.click(screen.getByRole("button", { name: /New style/ }));
    fireEvent.change(screen.getByPlaceholderText("e.g. Imperial Atlas"), {
      target: { value: "Royal Gazette" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save style" }));
    expect(mockSaveStyle).toHaveBeenCalledWith(
      expect.objectContaining({
        realm: "aurelia",
        setAsDefault: false,
        style: expect.objectContaining({
          id: "royal-gazette",
          name: "Royal Gazette",
        }),
      })
    );
  });

  it("builds live print export preview and PNG/SVG/PDF download links", () => {
    render(
      <MapOutputSheet
        open
        onOpenChange={jest.fn()}
        initialTab="export"
        realm="aurelia"
        canEdit
        getCurrentBBox={() => [1, 2, 3, 4]}
      />
    );

    const pngLink = screen.getByRole("link", { name: /PNG/ });
    const svgLink = screen.getByRole("link", { name: /SVG/ });
    const pdfLink = screen.getByRole("link", { name: /PDF/ });
    expect(pngLink).toHaveAttribute(
      "href",
      expect.stringContaining("/api/map-render/aurelia?style=political&template=poster&format=png&dpi=150")
    );
    expect(svgLink).toHaveAttribute("href", expect.stringContaining("format=svg"));
    expect(pdfLink).toHaveAttribute("href", expect.stringContaining("format=pdf"));

    // Switch template to Atlas page
    const atlasTab = screen.getByRole("radio", { name: "Atlas page" });
    fireEvent.click(atlasTab);
    expect(screen.getByRole("link", { name: /PDF/ })).toHaveAttribute(
      "href",
      expect.stringContaining("template=atlas-page")
    );
  });

  it("displays permanent classic-wiki image URLs, WikiOS embeds, and selected nation auto-map URLs", () => {
    render(
      <MapOutputSheet
        open
        onOpenChange={jest.fn()}
        initialTab="embed"
        realm="aurelia"
        canEdit
        selectedNation={{ id: "c-solaria", name: "Solaria" }}
        getCurrentBBox={() => null}
      />
    );

    expect(screen.getByText(/\/api\/map-render\/aurelia\?style=political&template=wiki-banner&format=png/)).toBeInTheDocument();
    expect(screen.getByText(/wikios-realm-map-placeholder.*data-mode="interactive"/)).toBeInTheDocument();
    expect(screen.getByText(/\/api\/map-render\/aurelia\/nation\/c-solaria\?kind=locator/)).toBeInTheDocument();
    expect(screen.getByText(/\/api\/map-render\/aurelia\/nation\/c-solaria\?kind=detail/)).toBeInTheDocument();

    // Switch WikiOS embed snippet to static mode
    const staticTab = screen.getByRole("radio", { name: "Static image" });
    fireEvent.click(staticTab);
    expect(screen.getByText(/wikios-realm-map-placeholder.*data-mode="static"/)).toBeInTheDocument();
  });
});
