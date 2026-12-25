"use client";

import { Fragment, type ReactNode } from "react";
import { ArrowLeft, Redo, Undo } from "iconoir-react";
import { Button } from "~/components/ui/button";
import { FacetMaterial } from "~/components/ui/facet";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbSeparator,
} from "~/components/ui/breadcrumb";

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

interface Crumb {
  label: string;
  onClick: () => void;
}

interface EditorTopBarProps {
  /** What is being edited: the last breadcrumb */
  title: string;
  /** The steps above it (Realm, Nation), each going back up */
  crumbs?: readonly Crumb[];
  /** When the last save landed: "Saved" fades out about 3 s after it */
  savedAt?: number | null;
  onDone: () => void;
  /** Optional desktop panel toggles (Outline, History) placed beside Done. */
  leadingControls?: ReactNode;
  history: HistoryControl;
  status: SaveStatus;
  /** The save error, shown when status is "error" */
  error?: string | null;
  onDismissError?: () => void;
  search?: ReactNode;
  presence?: ReactNode;
  settings?: ReactNode;
  menu?: ReactNode;
}

const STATUS_TEXT: Record<Exclude<SaveStatus, "error" | "idle">, string> = {
  saving: "Saving…",
  saved: "Saved",
};

function StatusText({
  status,
  error,
  onDismissError,
  savedAt,
}: Pick<EditorTopBarProps, "status" | "error" | "onDismissError" | "savedAt">) {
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
  // "Saving…" stays; "Saved" restarts its fade on every save (the key) and then fades out
  return (
    <span
      key={status === "saved" ? (savedAt ?? 0) : status}
      aria-live="polite"
      className={`text-label-secondary text-footnote ${status === "saved" ? "animate-[facet-fade-out_400ms_ease-out_3s_forwards]" : ""}`}
    >
      {STATUS_TEXT[status]}
    </span>
  );
}

/** The editor's one top bar: Done, what is being edited, undo and redo, save status, search and the ⋯ menu. */
export function EditorTopBar({
  title,
  crumbs = [],
  savedAt,
  onDone,
  leadingControls,
  history,
  status,
  error,
  onDismissError,
  search,
  presence,
  settings,
  menu,
}: EditorTopBarProps) {
  return (
    <FacetMaterial
      layer="chrome"
      className="facet-chrome-subtle z-chrome pointer-events-auto relative flex h-12 shrink-0 items-center gap-2 rounded-none border-x-0 border-t-0 px-2 shadow-none"
    >
      <Button variant="ghost" size="sm" onClick={onDone} aria-keyshortcuts="Escape">
        <ArrowLeft aria-hidden />
        Done
      </Button>
      {leadingControls && (
        <div className="hidden items-center gap-0.5 sm:flex">{leadingControls}</div>
      )}
      <Breadcrumb className="min-w-0">
        <BreadcrumbList className="flex-nowrap">
          {crumbs.map((crumb, i) => (
            <Fragment key={`${i}:${crumb.label}`}>
              <BreadcrumbItem className="hidden shrink-0 md:inline-flex">
                <BreadcrumbLink asChild>
                  <button type="button" onClick={crumb.onClick}>
                    {crumb.label}
                  </button>
                </BreadcrumbLink>
              </BreadcrumbItem>
              <BreadcrumbSeparator className="hidden md:inline-flex" />
            </Fragment>
          ))}
          <BreadcrumbItem className="min-w-0">
            <h1 className="text-headline text-label truncate" aria-current="page">
              {title}
            </h1>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>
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
        {presence}
        <StatusText
          status={status}
          error={error}
          onDismissError={onDismissError}
          savedAt={savedAt}
        />
        {search && <div className="hidden w-56 md:block">{search}</div>}
        {settings}
        {menu}
      </div>
    </FacetMaterial>
  );
}
