"use client";

/**
 * KeyboardShortcutSheet — Modal overlay listing all map editor keyboard shortcuts.
 */

import React from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "~/components/ui/dialog";

interface ShortcutEntry {
  keys: string;
  description: string;
}

interface ShortcutGroup {
  title: string;
  shortcuts: ShortcutEntry[];
}

const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    title: "Tools",
    shortcuts: [
      { keys: "V", description: "Select" },
      { keys: "L", description: "Lasso" },
      { keys: "Q", description: "Build" },
      { keys: "S", description: "Coastline" },
      { keys: "E", description: "Shape" },
      { keys: "X", description: "Split" },
      { keys: "M", description: "Merge" },
      { keys: "B", description: "Brush" },
      { keys: "T", description: "Trace" },
      { keys: "R", description: "Draw region" },
      { keys: "C", description: "Place" },
      { keys: "P", description: "Add place" },
      { keys: "K", description: "Add peak" },
      { keys: "N", description: "Add label" },
      { keys: "W", description: "Water and routes" },
      { keys: "I", description: "Draw lake" },
      { keys: "O", description: "Draw route" },
      { keys: "U", description: "Measure" },
    ],
  },
  {
    title: "Selection",
    shortcuts: [
      { keys: "Shift + Click", description: "Add or remove" },
      { keys: "Shift + Drag", description: "Select an area" },
      { keys: "Ctrl + A", description: "Select all" },
      { keys: "Ctrl + D", description: "Clear the selection" },
      { keys: "Ctrl + J", description: "Duplicate" },
      { keys: "Delete / Backspace", description: "Delete" },
      { keys: "Arrow keys", description: "Move the selected point" },
      { keys: "Shift + Arrow keys", description: "Move it 10 times further" },
    ],
  },
  {
    title: "Drawing",
    shortcuts: [
      { keys: "Enter", description: "Finish" },
      { keys: "Backspace / Ctrl + Z", description: "Remove the last point" },
      { keys: "Alt + Click", description: "Remove a point" },
      { keys: "Alt + Drag", description: "Move without snapping" },
      { keys: "Shift + Drag", description: "Move in a straight line" },
      { keys: "Space + Drag", description: "Move the map" },
      { keys: "Escape", description: "Cancel" },
    ],
  },
  {
    title: "Edit",
    shortcuts: [
      { keys: "Ctrl + Z", description: "Undo" },
      { keys: "Ctrl + Shift + Z / Ctrl + Y", description: "Redo" },
      { keys: "Ctrl + S", description: "Save the open form" },
    ],
  },
  {
    title: "View",
    shortcuts: [
      { keys: "G", description: "Grid" },
      { keys: "H", description: "Gaps and regions without cities" },
      { keys: "?", description: "This sheet" },
    ],
  },
];

interface KeyboardShortcutSheetProps {
  onClose: () => void;
}

export function KeyboardShortcutSheet({ onClose }: KeyboardShortcutSheetProps) {
  // Opened from the keyboard (?), so it appears and leaves with no animation.
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="rounded-card max-h-[80vh] gap-0 overflow-y-auto p-0 duration-0 data-[state=closed]:animate-none data-[state=open]:animate-none sm:max-w-lg">
        <DialogHeader className="border-separator border-b px-5 py-3 pr-12">
          <DialogTitle className="text-body">Keyboard shortcuts</DialogTitle>
        </DialogHeader>

        <div className="space-y-5 p-5">
          {SHORTCUT_GROUPS.map((group) => (
            <div key={group.title}>
              <h3 className="text-caption text-label-secondary mb-2 font-medium">{group.title}</h3>
              <div className="space-y-1">
                {group.shortcuts.map((shortcut) => (
                  <div
                    key={shortcut.keys}
                    className="hover:bg-fill-3 rounded-control-sm text-body flex items-center justify-between px-2 py-2"
                  >
                    <span className="text-label-secondary">{shortcut.description}</span>
                    <div className="flex items-center gap-1">
                      {shortcut.keys.split(/( \+ | \/ )/).map((part, i) => {
                        const trimmed = part.trim();
                        if (trimmed === "+" || trimmed === "/") {
                          return (
                            <span key={i} className="text-label-secondary text-footnote">
                              {trimmed}
                            </span>
                          );
                        }
                        return (
                          <kbd
                            key={i}
                            className="border-separator bg-fill-3 text-label text-caption shadow-card rounded-control-sm inline-flex min-w-[24px] items-center justify-center border px-2 py-0.5"
                          >
                            {trimmed}
                          </kbd>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
