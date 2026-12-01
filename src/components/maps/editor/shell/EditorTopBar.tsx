"use client";

import type React from "react";
import { ArrowLeft, Redo, Undo } from "iconoir-react";
import { Button } from "~/components/ui/button";
import { FacetMaterial } from "~/components/ui/facet";

export type SaveStatus = "idle" | "saving" | "saved" | "error";

interface HistoryControl {
  canUndo: boolean;
  canRedo: boolean;
  undoLabel?: string;
  redoLabel?: string;
  onUndo: () => void;
  onRedo: () => void;
  busy?: boolean;
}

interface EditorTopBarProps {
  title: string;
  onDone: () => void;
  history: HistoryControl;
  status: SaveStatus;
  /** The save error, shown when status is "error" */
  error?: string | null;
  onDismissError?: () => void;
  search?: React.ReactNode;
  menu?: React.ReactNode;
}

const STATUS_TEXT: Record<Exclude<SaveStatus, "error" | "idle">, string> = {
  saving: "Saving…",
  saved: "Saved",
};

function StatusText({ status, error, onDismissError }: Pick<EditorTopBarProps, "status" | "error" | "onDismissError">) {
  if (status === "idle") return null;
  if (status === "error") {
    return (
      <span role="alert" className="text-destructive text-footnote flex items-center gap-2">
        {error ?? "Could not save"}
        {onDismissError && (
          <Button variant="ghost" size="xs" onClick={onDismissError}>
            Dismiss
          </Button>
        )}
      </span>
    );
  }
  return (
    <span aria-live="polite" className="text-label-secondary text-footnote">
      {STATUS_TEXT[status]}
    </span>
  );
}

/** The editor's one top bar: Done, what is being edited, undo and redo, save status, search and the ⋯ menu. */
export function EditorTopBar({
  title,
  onDone,
  history,
  status,
  error,
  onDismissError,
  search,
  menu,
}: EditorTopBarProps) {
  return (
    <FacetMaterial
      layer="chrome"
      className="facet-chrome-subtle pointer-events-auto flex h-12 shrink-0 items-center gap-2 rounded-none border-x-0 border-t-0 px-2 shadow-none"
    >
      <Button variant="ghost" size="sm" onClick={onDone} aria-keyshortcuts="Escape">
        <ArrowLeft aria-hidden />
        Done
      </Button>
      <h1 className="text-headline text-label min-w-0 truncate">{title}</h1>
      <div className="flex items-center">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={history.undoLabel ? `Undo ${history.undoLabel}` : "Undo"}
          title={history.undoLabel ? `Undo: ${history.undoLabel}` : "Nothing to undo"}
          aria-keyshortcuts="Control+Z"
          disabled={!history.canUndo || history.busy}
          onClick={history.onUndo}
        >
          <Undo aria-hidden />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={history.redoLabel ? `Redo ${history.redoLabel}` : "Redo"}
          title={history.redoLabel ? `Redo: ${history.redoLabel}` : "Nothing to redo"}
          aria-keyshortcuts="Control+Shift+Z"
          disabled={!history.canRedo || history.busy}
          onClick={history.onRedo}
        >
          <Redo aria-hidden />
        </Button>
      </div>
      <div className="ml-auto flex min-w-0 items-center gap-2">
        <StatusText status={status} error={error} onDismissError={onDismissError} />
        {search && <div className="hidden w-56 md:block">{search}</div>}
        {menu}
      </div>
    </FacetMaterial>
  );
}
