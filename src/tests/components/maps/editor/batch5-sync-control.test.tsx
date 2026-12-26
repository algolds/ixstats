/**
 * @jest-environment jsdom
 */
import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { SyncControlSheet } from "~/components/maps/editor/sync/SyncControlSheet";
import { AttentionList } from "~/components/maps/editor/outline/AttentionList";
import { OfficersSection } from "~/app/r/[realm]/_components/manage/OfficersSection";
import { factMismatchAttention } from "~/lib/maps/editor/attention";
import { MAP_SCOPED_FLAG } from "~/lib/realms/realm-region";

const mockUpdateSource = jest.fn();
const mockApplyFacts = jest.fn();
const mockSyncWiki = jest.fn();
const mockUpdateOfficer = jest.fn();
const mockInvalidate = jest.fn();
let mockIsFounder = true;

jest.mock("~/hooks/useNotify", () => ({
  useNotify: () => ({
    success: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
  }),
}));

jest.mock("~/context/auth-context", () => ({
  useUser: () => ({ user: { id: "founder-1" } }),
}));

jest.mock("~/trpc/react", () => ({
  api: {
    useUtils: () => ({
      geoEditor: { realmSyncOverview: { invalidate: mockInvalidate } },
      realms: { region: { invalidate: mockInvalidate } },
    }),
    geoEditor: {
      realmSyncOverview: {
        useQuery: () => ({
          data: {
            realmId: "r1",
            realmSlug: "aurelia",
            realmName: "Aurelia",
            factsSource: "player",
            mismatches: [
              {
                countryId: "c1",
                countryName: "Solaria",
                field: "area",
                measured: "25,000 km²",
                stated: "10,000 km²",
              },
            ],
            allMismatches: [
              {
                countryId: "c1",
                countryName: "Solaria",
                field: "area",
                measured: "25,000 km²",
                stated: "10,000 km²",
              },
            ],
            canEdit: true,
            isFounder: mockIsFounder,
            mapPowers: {
              map_import: true,
              map_revert: true,
              map_approve: true,
              map_generate: true,
              map_coastline: false,
              map_delete_shape: false,
              map_restore_checkpoint: false,
            },
          },
        }),
      },
      wholeMapExportSummary: {
        useQuery: () => ({
          data: {
            realmSlug: "aurelia",
            filename: "aurelia-whole-map.geojson",
            downloadPath: "/api/map-render/aurelia/export.geojson",
            counts: {
              nations: 12,
              landmass: 3,
              regions: 48,
              cities: 85,
              places: 24,
              water: 19,
              labels: 15,
              total: 206,
            },
          },
        }),
      },
      updateRealmFactsSource: {
        useMutation: () => ({ mutate: mockUpdateSource, isPending: false }),
      },
      applyMeasuredFacts: {
        useMutation: () => ({ mutate: mockApplyFacts, isPending: false }),
      },
      autoSyncWikiLinks: {
        useMutation: (opts?: { onSuccess?: (res: unknown) => void }) => ({
          isPending: false,
          mutate: (args: unknown) => {
            mockSyncWiki(args);
            opts?.onSuccess?.({ scanned: 10, alreadyLinked: 0, matched: 4, updated: 4, broken: 1, changes: [], brokenLinks: [] });
          },
        }),
      },
    },
    realms: {
      region: {
        officerCandidates: { useQuery: () => ({ data: [] }) },
        updateOfficer: { useMutation: () => ({ mutate: mockUpdateOfficer, isPending: false }) },
        removeOfficer: { useMutation: () => ({ mutate: jest.fn(), isPending: false }) },
        appointOfficer: { useMutation: () => ({ mutate: jest.fn(), isPending: false }) },
      },
    },
  },
}));

describe("Batch 5 SyncControlSheet", () => {
  beforeEach(() => {
    mockIsFounder = true;
    mockUpdateSource.mockClear();
    mockApplyFacts.mockClear();
    mockSyncWiki.mockClear();
  });

  it("toggles realm factsSource and displays mismatches with one-click Sync", () => {
    render(
      <SyncControlSheet open onOpenChange={jest.fn()} initialTab="facts" realm="aurelia" />
    );

    expect(screen.getByText("Solaria · area")).toBeInTheDocument();
    expect(screen.getByText(/Map: 25,000 km² · Stated: 10,000 km²/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("radio", { name: "Measured from the map" }));
    expect(mockUpdateSource).toHaveBeenCalledWith({ realm: "aurelia", factsSource: "map" });

    fireEvent.click(screen.getByRole("button", { name: "Use map value" }));
    expect(mockApplyFacts).toHaveBeenCalledWith({ realm: "aurelia", countryId: "c1" });
  });

  it("disables founder-only facts/wiki write actions for non-founder officers while keeping Preview audit enabled", () => {
    mockIsFounder = false;
    render(
      <SyncControlSheet open onOpenChange={jest.fn()} initialTab="wiki" realm="aurelia" />
    );
    expect(screen.getByRole("button", { name: /Match wiki links/ })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: /Preview matches/ }));
    expect(mockSyncWiki).toHaveBeenCalledWith({ realm: "aurelia", dryRun: true });
  });

  it("runs automatic Feature ↔ Wiki link matching and shows counts", () => {
    render(
      <SyncControlSheet open onOpenChange={jest.fn()} initialTab="wiki" realm="aurelia" />
    );
    fireEvent.click(screen.getByRole("button", { name: /Match wiki links/ }));
    expect(mockSyncWiki).toHaveBeenCalledWith({ realm: "aurelia", dryRun: false });
    expect(screen.getByText("10")).toBeInTheDocument();
    expect(screen.getByText("Broken links")).toBeInTheDocument();
  });

  it("provides Whole-map GeoJSON download and shows active granular map officer powers", () => {
    mockIsFounder = false;
    render(
      <SyncControlSheet open onOpenChange={jest.fn()} initialTab="export" realm="aurelia" />
    );
    const link = screen.getByRole("link", { name: /Download/ });
    expect(link).toHaveAttribute("href", expect.stringContaining("/api/map-render/aurelia/export.geojson"));
    expect(screen.getByText("12 nations")).toBeInTheDocument();
    expect(screen.getByText("48 regions")).toBeInTheDocument();
    expect(screen.getByText("Edit coastlines & islands")).toBeInTheDocument();
    expect(screen.getAllByText("Founder only")).toHaveLength(3);
  });
});

describe("Batch 5 AttentionList fact mismatches & OfficersSection granular map powers", () => {
  it("renders stated-vs-measured fact mismatches in Needs attention", () => {
    const items = factMismatchAttention([
      {
        countryId: "c1",
        countryName: "Solaria",
        field: "capital",
        measured: "Solis",
        stated: "Old Town",
      },
    ]);
    render(<AttentionList items={items} canSelect={() => true} onSelect={jest.fn()} />);
    expect(
      screen.getByText("Solaria capital: map says Solis, stated Old Town")
    ).toBeInTheDocument();
  });

  it("pre-checks the 4 classic powers for legacy Map officers and saves scoped granular map powers", () => {
    mockUpdateOfficer.mockClear();
    render(
      <OfficersSection
        slug="aurelia"
        manage={{
          isFounder: true,
          archived: false,
          officers: [
            {
              userId: "off-1",
              name: "Cartographer Ana",
              title: "Royal Cartographer",
              powers: ["map"],
            },
          ],
        } as never}
      />
    );

    const importBox = screen.getAllByRole("checkbox", { name: /Import maps/ })[0]!;
    const coastlineBox = screen.getAllByRole("checkbox", { name: /Edit coastlines/ })[0]!;
    expect(importBox).toHaveAttribute("data-state", "checked");
    expect(coastlineBox).toHaveAttribute("data-state", "unchecked");

    // Uncheck Import maps, grant Edit coastlines, and Save
    fireEvent.click(importBox);
    fireEvent.click(coastlineBox);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(mockUpdateOfficer).toHaveBeenCalledWith(
      expect.objectContaining({
        slug: "aurelia",
        userId: "off-1",
        powers: expect.arrayContaining([
          "map",
          MAP_SCOPED_FLAG,
          "map_revert",
          "map_approve",
          "map_generate",
          "map_coastline",
        ]),
      })
    );
    const savedPowers = (mockUpdateOfficer.mock.calls[0]?.[0] as { powers: string[] }).powers;
    expect(savedPowers).not.toContain("map_import");
  });
});
