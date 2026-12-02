"use client";

import { useState } from "react";
import { Check, MapPin, Plus, Trash, Undo } from "iconoir-react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { FacetList, FacetRow } from "~/components/ui/facet-list";
import { Input } from "~/components/ui/input";
import { SegmentedControl } from "~/components/ui/segmented-control";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "~/components/ui/sheet";
import { useNotify } from "~/hooks/useNotify";
import type { MapNote } from "~/lib/maps/map-notes";
import { api } from "~/trpc/react";

interface MapNotesSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  realm: string | undefined;
  selectedNation: { featureId: string; countryId: string | null; name: string } | null;
  getMapCenter: () => [number, number] | null;
  onFocusNote: (note: MapNote) => void;
}

const FILTERS = [
  { value: "open", label: "Open" },
  { value: "resolved", label: "Resolved" },
] as const;

const PIN_MODES = [
  { value: "spot", label: "Pin to map centre" },
  { value: "nation", label: "Pin to nation" },
] as const;

function MapNotesBody({
  realm,
  selectedNation,
  getMapCenter,
  onFocusNote,
}: Omit<MapNotesSheetProps, "open" | "onOpenChange">) {
  const notify = useNotify();
  const utils = api.useUtils();
  const [filter, setFilter] = useState<"open" | "resolved">("open");
  const [pinMode, setPinMode] = useState<"spot" | "nation">(selectedNation ? "nation" : "spot");
  const [text, setText] = useState("");

  const { data: notes = [] } = api.geoEditor.listMapNotes.useQuery({
    realm,
    includeResolved: true,
  });

  const invalidate = () => void utils.geoEditor.listMapNotes.invalidate();

  const createNote = api.geoEditor.createMapNote.useMutation({
    onSuccess: () => {
      setText("");
      notify.success("Map note pinned", "Listed under Needs attention until resolved.");
      invalidate();
    },
    onError: (err) => notify.error("Could not pin note", err.message),
  });

  const toggleResolve = api.geoEditor.resolveMapNote.useMutation({
    onSuccess: (note) => {
      notify.success(note.resolvedAt ? "Note resolved" : "Note reopened");
      invalidate();
    },
    onError: (err) => notify.error("Could not update note", err.message),
  });

  const removeNote = api.geoEditor.deleteMapNote.useMutation({
    onSuccess: () => {
      notify.success("Note deleted");
      invalidate();
    },
    onError: (err) => notify.error("Could not delete note", err.message),
  });

  const shown = notes.filter((n) => (filter === "open" ? !n.resolvedAt : !!n.resolvedAt));

  const submit = () => {
    const trimmed = text.trim();
    if (!trimmed) return;
    const center = getMapCenter();
    const attachNation = pinMode === "nation" && selectedNation;
    createNote.mutate({
      realm,
      text: trimmed,
      coordinates: center,
      featureId: attachNation ? selectedNation.featureId : null,
      countryId: attachNation ? selectedNation.countryId : null,
      nationName: attachNation ? selectedNation.name : null,
    });
  };

  return (
    <div className="space-y-4">
      <div className="border-separator bg-surface-secondary space-y-2.5 rounded-md border p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-caption-1 text-label font-medium">Pin a new admin note</span>
          {selectedNation && (
            <SegmentedControl
              aria-label="Note anchor target"
              size="sm"
              options={PIN_MODES}
              value={pinMode}
              onValueChange={setPinMode}
            />
          )}
        </div>
        <div className="flex gap-2">
          <Input
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") submit();
            }}
            placeholder={
              pinMode === "nation" && selectedNation
                ? `Note for ${selectedNation.name}…`
                : "Note at current map centre…"
            }
          />
          <Button size="sm" disabled={!text.trim() || createNote.isPending} onClick={submit}>
            <Plus className="size-3.5" aria-hidden />
            Pin
          </Button>
        </div>
      </div>

      <SegmentedControl
        aria-label="Filter map notes"
        size="sm"
        options={FILTERS}
        value={filter}
        onValueChange={setFilter}
      />

      {shown.length === 0 ? (
        <p className="text-caption-1 text-label-secondary py-4 text-center">
          {filter === "open"
            ? "No open map notes. Pinned notes appear here and under Needs attention."
            : "No resolved notes yet."}
        </p>
      ) : (
        <FacetList>
          {shown.map((note) => (
            <FacetRow
              key={note.id}
              leading={<MapPin className="text-warning size-4" aria-hidden />}
              title={
                <span className="inline-flex flex-wrap items-center gap-1.5">
                  <span>{note.text}</span>
                  {note.nationName && <Badge variant="secondary">{note.nationName}</Badge>}
                </span>
              }
              subtitle={`By ${note.authorName}${note.coordinates ? ` · ${note.coordinates[1].toFixed(2)}, ${note.coordinates[0].toFixed(2)}` : ""}`}
              trailing={
                <div className="flex items-center gap-1">
                  <Button size="xs" variant="ghost" onClick={() => onFocusNote(note)}>
                    Show
                  </Button>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={note.resolvedAt ? "Reopen note" : "Resolve note"}
                    disabled={toggleResolve.isPending}
                    onClick={() =>
                      toggleResolve.mutate({
                        realm,
                        noteId: note.id,
                        resolved: !note.resolvedAt,
                      })
                    }
                  >
                    {note.resolvedAt ? (
                      <Undo className="size-3.5" aria-hidden />
                    ) : (
                      <Check className="size-3.5" aria-hidden />
                    )}
                  </Button>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label="Delete note"
                    disabled={removeNote.isPending}
                    onClick={() => removeNote.mutate({ realm, noteId: note.id })}
                  >
                    <Trash className="size-3.5" aria-hidden />
                  </Button>
                </div>
              }
            />
          ))}
        </FacetList>
      )}
    </div>
  );
}

/** Realm-admin-only Map Notes sheet (Batch 6). */
export function MapNotesSheet({
  open,
  onOpenChange,
  realm,
  selectedNation,
  getMapCenter,
  onFocusNote,
}: MapNotesSheetProps) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-lg">
        <SheetHeader className="pb-3">
          <SheetTitle>Map notes</SheetTitle>
          <SheetDescription>
            Realm-admin-only notes pinned to spots or nations. Open notes stay under Needs attention
            until resolved.
          </SheetDescription>
        </SheetHeader>
        {open && (
          <MapNotesBody
            realm={realm}
            selectedNation={selectedNation}
            getMapCenter={getMapCenter}
            onFocusNote={onFocusNote}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}
