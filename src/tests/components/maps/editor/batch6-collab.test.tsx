/**
 * @jest-environment jsdom
 */
import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import {
  EditorPresenceBar,
  SoftLockBanner,
} from "~/components/maps/editor/collab/EditorPresenceBar";
import { MapNotesSheet } from "~/components/maps/editor/collab/MapNotesSheet";
import { DraftsCheckpointsSheet } from "~/components/maps/editor/drafts/DraftsCheckpointsSheet";
import { AttentionList } from "~/components/maps/editor/outline/AttentionList";
import { noteAttention } from "~/lib/maps/editor/attention";
import type { EditorPresenceEntry } from "~/lib/maps/map-update-bus";

const mockCreateNote = jest.fn();
const mockResolveNote = jest.fn();
const mockDeleteNote = jest.fn();
const mockCreateDraft = jest.fn();
const mockConfirm = jest.fn();

jest.mock("~/hooks/useNotify", () => ({
  useNotify: () => ({
    success: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
  }),
}));

jest.mock("~/components/maps/editor/components/EditorConfirmDialog", () => ({
  confirmEditorAction: (...args: unknown[]) => mockConfirm(...args),
}));

jest.mock("~/trpc/react", () => ({
  api: {
    useUtils: () => ({
      geoEditor: {
        listMapNotes: { invalidate: jest.fn() },
        listDrafts: { invalidate: jest.fn() },
      },
    }),
    geoEditor: {
      listMapNotes: {
        useQuery: () => ({
          data: [
            {
              id: "note_1",
              text: "Smooth southern peninsula",
              coordinates: [10.5, 20.25],
              featureId: "nat-solaria",
              countryId: "c-solaria",
              nationName: "Solaria",
              authorId: "u-ana",
              authorName: "Ana",
              createdAt: "2026-12-02T12:00:00.000Z",
              resolvedAt: null,
              resolvedBy: null,
            },
          ],
        }),
      },
      createMapNote: { useMutation: () => ({ mutate: mockCreateNote, isPending: false }) },
      resolveMapNote: { useMutation: () => ({ mutate: mockResolveNote, isPending: false }) },
      deleteMapNote: { useMutation: () => ({ mutate: mockDeleteNote, isPending: false }) },
      listDrafts: { useQuery: () => ({ data: [], isLoading: false }) },
      createDraft: { useMutation: () => ({ mutate: mockCreateDraft, isPending: false }) },
      discardDraft: { useMutation: () => ({ mutate: jest.fn(), isPending: false }) },
      listCheckpoints: { useQuery: () => ({ data: { items: [], maxCount: 10 }, isLoading: false }) },
    },
  },
}));

const ANA_RESHAPING: EditorPresenceEntry = {
  userId: "u-ana",
  displayName: "Ana",
  realmId: "r1",
  featureId: "nat-solaria",
  countryId: "c-solaria",
  nationName: "Solaria",
  reshaping: true,
  updatedAt: Date.now(),
};

describe("Batch 6 live presence pills & soft-lock banner", () => {
  it("shows active co-editors and their selected nation in EditorPresenceBar", () => {
    render(<EditorPresenceBar editors={[ANA_RESHAPING]} />);
    expect(screen.getByLabelText("Active co-editors")).toBeInTheDocument();
    expect(screen.getByText("AN")).toBeInTheDocument();
    expect(screen.getByText("Solaria")).toBeInTheDocument();
    expect(screen.getByTitle("Ana is reshaping Solaria")).toBeInTheDocument();
  });

  it("renders 'Ana is reshaping this' in SoftLockBanner when soft-locked", () => {
    render(<SoftLockBanner locker={ANA_RESHAPING} />);
    expect(screen.getByText("Ana is reshaping this")).toBeInTheDocument();
  });
});

describe("Batch 6 soft-lock warning before starting a draft", () => {
  beforeEach(() => {
    mockCreateDraft.mockClear();
    mockConfirm.mockReset();
  });

  it("warns and asks confirmation before creating a draft while another editor is reshaping", async () => {
    mockConfirm.mockResolvedValueOnce(false);
    render(
      <DraftsCheckpointsSheet
        open
        onOpenChange={jest.fn()}
        initialTab="drafts"
        realm="aurelia"
        activeReshapers={[ANA_RESHAPING]}
        onOpenDraft={jest.fn()}
        onRequestPublish={jest.fn()}
        onRequestPreviewShare={jest.fn()}
        onCompareOverlay={jest.fn()}
        onFitBBox={jest.fn()}
        onRestored={jest.fn()}
      />
    );

    expect(screen.getByText(/Ana is reshaping Solaria right now/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("New draft name"), {
      target: { value: "Southern Expansion" },
    });
    fireEvent.click(screen.getByRole("button", { name: /New draft/ }));

    expect(mockConfirm).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Ana is reshaping Solaria",
      })
    );
    await Promise.resolve();
    expect(mockCreateDraft).not.toHaveBeenCalled();
  });
});

describe("Batch 6 MapNotesSheet & Needs attention notes", () => {
  beforeEach(() => {
    mockCreateNote.mockClear();
    mockResolveNote.mockClear();
  });

  it("pins a new note, focuses existing notes, and resolves them", () => {
    const onFocus = jest.fn();
    render(
      <MapNotesSheet
        open
        onOpenChange={jest.fn()}
        realm="aurelia"
        selectedNation={{ featureId: "nat-solaria", countryId: "c-solaria", name: "Solaria" }}
        getMapCenter={() => [15, 25]}
        onFocusNote={onFocus}
      />
    );

    expect(screen.getByText("Smooth southern peninsula")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Show" }));
    expect(onFocus).toHaveBeenCalledWith(expect.objectContaining({ id: "note_1" }));

    fireEvent.click(screen.getByRole("button", { name: "Resolve note" }));
    expect(mockResolveNote).toHaveBeenCalledWith({
      realm: "aurelia",
      noteId: "note_1",
      resolved: true,
    });

    fireEvent.change(screen.getByPlaceholderText(/Note for Solaria/), {
      target: { value: "Check river mouth" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Pin/ }));
    expect(mockCreateNote).toHaveBeenCalledWith(
      expect.objectContaining({
        realm: "aurelia",
        text: "Check river mouth",
        coordinates: [15, 25],
        featureId: "nat-solaria",
        nationName: "Solaria",
      })
    );
  });

  it("lists unresolved admin map notes under Needs attention", () => {
    const items = noteAttention([
      { id: "note_1", text: "Smooth southern peninsula", nationName: "Solaria", coordinates: [10, 20] },
    ]);
    const onSelect = jest.fn();
    render(<AttentionList items={items} canSelect={() => true} onSelect={onSelect} />);
    const row = screen.getByText("Note on Solaria: Smooth southern peninsula");
    expect(row).toBeInTheDocument();
    fireEvent.click(row);
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ noteId: "note_1" }));
  });
});
