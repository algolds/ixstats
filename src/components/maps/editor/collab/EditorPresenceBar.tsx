"use client";

import { WarningTriangle } from "iconoir-react";
import { Badge } from "~/components/ui/badge";
import { FacetMaterial } from "~/components/ui/facet";
import type { EditorPresenceEntry } from "~/lib/maps/map-update-bus";

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ""}${parts[parts.length - 1]![0] ?? ""}`.toUpperCase();
}

/**
 * Compact live co-editor presence pills for the editor top bar: shows who else is in the editor
 * and which nation they have selected (plus reshaping indicator).
 */
export function EditorPresenceBar({ editors }: { editors: readonly EditorPresenceEntry[] }) {
  if (editors.length === 0) return null;
  const shown = editors.slice(0, 4);
  const extra = editors.length - shown.length;

  return (
    <div
      role="status"
      aria-label="Active co-editors"
      className="hidden items-center gap-1.5 lg:flex"
    >
      {shown.map((editor) => {
        const detail = editor.nationName
          ? editor.reshaping
            ? `${editor.displayName} is reshaping ${editor.nationName}`
            : `${editor.displayName} · viewing ${editor.nationName}`
          : `${editor.displayName} is in the editor`;
        return (
          <span
            key={editor.userId}
            title={detail}
            className="border-separator bg-surface-secondary text-caption-1 text-label inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5"
          >
            <span
              className={`size-2 shrink-0 rounded-full ${
                editor.reshaping ? "bg-warning animate-pulse" : "bg-success"
              }`}
              aria-hidden
            />
            <span className="font-medium">{initialsOf(editor.displayName)}</span>
            <span className="text-label-secondary max-w-24 truncate">
              {editor.nationName ?? editor.displayName}
            </span>
          </span>
        );
      })}
      {extra > 0 && <Badge variant="secondary">+{extra}</Badge>}
    </div>
  );
}

/**
 * Soft-lock banner rendered when another editor is currently reshaping the selected nation.
 */
export function SoftLockBanner({ locker }: { locker: EditorPresenceEntry | null }) {
  if (!locker) return null;
  return (
    <FacetMaterial
      layer="chrome"
      role="status"
      aria-label={`${locker.displayName} is reshaping this`}
      className="facet-chrome-subtle border-separator pointer-events-auto flex items-center gap-2 border-b px-3 py-1.5"
    >
      <WarningTriangle className="text-warning size-4 shrink-0" aria-hidden />
      <span className="text-footnote text-label font-medium">
        {locker.displayName} is reshaping this
      </span>
      <span className="text-caption-1 text-label-secondary">
        Edits are soft-locked — coordinate before saving overlapping border changes.
      </span>
    </FacetMaterial>
  );
}
