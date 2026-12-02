import { fireEvent, render, screen, within } from "@testing-library/react";
import { DraftStatusBar } from "~/components/maps/editor/drafts/DraftStatusBar";
import { PublishDraftDialog } from "~/components/maps/editor/drafts/PublishDraftDialog";
import { DraftsCheckpointsSheet } from "~/components/maps/editor/drafts/DraftsCheckpointsSheet";

const publishMutate = jest.fn();
const createDraftMutate = jest.fn();
const createCheckpointMutate = jest.fn();

const mockMergePreview = {
  draftId: "dr_1",
  name: "Eastern Continent",
  draftRealmId: "r_draft_1",
  plan: {
    unchangedCount: 5,
    cleanChanges: [
      { key: "layer:political:newland", kind: "nation", featureId: "newland", name: "Newland", status: "added", bbox: [0, 0, 1, 1] },
    ],
    conflicts: [
      {
        key: "layer:political:caphiria",
        kind: "nation",
        featureId: "caphiria",
        name: "Caphiria",
        liveStatus: "changed",
        draftStatus: "changed",
        liveGeometry: null,
        draftGeometry: null,
        bbox: [1, 2, 3, 4],
      },
    ],
    conflictGeoJSON: { type: "FeatureCollection", features: [] },
  },
  liveVsDraft: { counts: { added: 1, removed: 0, changed: 1 }, items: [], overlayGeoJSON: { type: "FeatureCollection", features: [] } },
};

jest.mock("~/hooks/useNotify", () => ({ useNotify: () => ({ success: jest.fn(), error: jest.fn() }) }));
jest.mock("~/components/ui/value-select", () => jest.requireActual("~/tests/helpers/native-value-select"));
jest.mock("~/trpc/react", () => ({
  api: {
    useUtils: () => ({
      geoCore: { listCountries: { invalidate: jest.fn() }, getMapBundleMarkers: { invalidate: jest.fn() }, getMapBundleDetail: { invalidate: jest.fn() } },
      realms: { map: { version: { invalidate: jest.fn() } } },
      geoEditor: {
        listDrafts: { invalidate: jest.fn() },
        listCheckpoints: { invalidate: jest.fn() },
        mapHistory: { invalidate: jest.fn() },
        mapUndoState: { invalidate: jest.fn() },
      },
    }),
    geoEditor: {
      previewDraftMerge: {
        useQuery: (_input: unknown, opts: { enabled: boolean }) => ({
          data: opts.enabled ? mockMergePreview : undefined,
          isLoading: false,
          error: null,
        }),
      },
      publishDraft: { useMutation: () => ({ mutate: publishMutate, isPending: false }) },
      listDrafts: { useQuery: () => ({ data: [], isLoading: false }) },
      createDraft: { useMutation: () => ({ mutate: createDraftMutate, isPending: false }) },
      discardDraft: { useMutation: () => ({ mutate: jest.fn(), isPending: false }) },
      listCheckpoints: {
        useQuery: () => ({
          data: {
            maxCount: 10,
            items: [
              {
                id: "cp_1",
                name: "Season 4",
                byName: "Admin",
                createdAt: new Date().toISOString(),
                summary: { layerCount: 40, nationCount: 12, labelCount: 3 },
              },
            ],
          },
          isLoading: false,
        }),
      },
      createCheckpoint: { useMutation: () => ({ mutate: createCheckpointMutate, isPending: false }) },
      restoreCheckpoint: { useMutation: () => ({ mutate: jest.fn(), isPending: false }) },
      deleteCheckpoint: { useMutation: () => ({ mutate: jest.fn(), isPending: false }) },
      compareMapState: {
        useQuery: () => ({
          data: {
            label: "Season 4",
            comparedAt: new Date().toISOString(),
            diff: {
              counts: { added: 1, removed: 0, changed: 0 },
              items: [{ key: "layer:political:newland", kind: "nation", featureId: "newland", name: "Newland", status: "added", areaDeltaSqKm: 420, bbox: [0, 0, 1, 1] }],
              overlayGeoJSON: { type: "FeatureCollection", features: [] },
            },
          },
          isLoading: false,
        }),
      },
    },
  },
}));

beforeEach(() => {
  publishMutate.mockReset();
  createDraftMutate.mockReset();
  createCheckpointMutate.mockReset();
});

describe("DraftStatusBar", () => {
  it("shows Publish, Preview link, and Discard for editors, and hides them in read-only preview", () => {
    const onPublish = jest.fn();
    const { rerender } = render(
      <DraftStatusBar
        draftName="Eastern Continent"
        sourceName="Ostrava"
        canEdit
        comparingLive={false}
        onToggleCompareLive={jest.fn()}
        onOpenLive={jest.fn()}
        onSharePreview={jest.fn()}
        onPublish={onPublish}
        onDiscard={jest.fn()}
      />
    );
    expect(screen.getByText("Private draft")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Publish…" }));
    expect(onPublish).toHaveBeenCalledTimes(1);

    rerender(
      <DraftStatusBar
        draftName="Eastern Continent"
        sourceName="Ostrava"
        canEdit={false}
        comparingLive={false}
        onToggleCompareLive={jest.fn()}
        onOpenLive={jest.fn()}
      />
    );
    expect(screen.getByText("Read-only preview")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Publish…" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Compare with live" })).toBeInTheDocument();
  });
});

describe("PublishDraftDialog", () => {
  it("blocks publishing until every conflict has an explicit resolution", () => {
    const onFit = jest.fn();
    render(
      <PublishDraftDialog
        open
        onOpenChange={jest.fn()}
        realm="ostrava"
        draftId="dr_1"
        draftName="Eastern Continent"
        onConflictOverlay={jest.fn()}
        onFitBBox={onFit}
        onPublished={jest.fn()}
      />
    );

    const publishBtn = screen.getByRole("button", { name: /Resolve 1 conflict/ });
    expect(publishBtn).toBeDisabled();

    // Pick "Use draft" for the conflicted nation
    const group = screen.getByRole("radiogroup", { name: "Resolution for Caphiria" });
    fireEvent.click(within(group).getByRole("radio", { name: "Use draft" }));

    const readyBtn = screen.getByRole("button", { name: "Publish to live map" });
    expect(readyBtn).toBeEnabled();
    fireEvent.click(readyBtn);
    expect(publishMutate).toHaveBeenCalledWith({
      realm: "ostrava",
      draftId: "dr_1",
      resolutions: { "layer:political:caphiria": "draft" },
    });
  });
});

describe("DraftsCheckpointsSheet", () => {
  it("creates drafts, shows checkpoint counts, and switches to Compare with dashed overlay", () => {
    const onCompareOverlay = jest.fn();
    render(
      <DraftsCheckpointsSheet
        open
        onOpenChange={jest.fn()}
        initialTab="drafts"
        realm="ostrava"
        onOpenDraft={jest.fn()}
        onRequestPublish={jest.fn()}
        onRequestPreviewShare={jest.fn()}
        onCompareOverlay={onCompareOverlay}
        onFitBBox={jest.fn()}
        onRestored={jest.fn()}
      />
    );

    fireEvent.change(screen.getByLabelText("New draft name"), { target: { value: "Big Rework" } });
    fireEvent.click(screen.getByRole("button", { name: "New draft" }));
    expect(createDraftMutate).toHaveBeenCalledWith({ realm: "ostrava", name: "Big Rework" });

    // Switch to Checkpoints tab (Radix Tabs activates on mouseDown)
    const cpTab = screen.getByRole("tab", { name: "Checkpoints" });
    fireEvent.mouseDown(cpTab);
    fireEvent.click(cpTab);
    expect(screen.getByText(/1 of 10 checkpoints saved/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Compare" }));

    // Clicking Compare on a checkpoint switches to Compare tab and triggers dashed overlay
    expect(screen.getByText("Newland")).toBeInTheDocument();
    expect(onCompareOverlay).toHaveBeenCalled();
  });
});
