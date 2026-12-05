"use client";

import { useEffect, useRef } from "react";
import type { useMapEditor } from "~/hooks/useMapEditor";
import type { useBorderEditor } from "~/hooks/useBorderEditor";
import type { useProvinceImporter } from "~/hooks/useProvinceImporter";
import {
  shortcutTable,
  variantShortcutTable,
  type ToolSlotId,
  type ToolVariant,
} from "~/lib/maps/editor/tool-slots";
import { isEditorConfirmOpen } from "~/components/maps/editor/components/EditorConfirmDialog";
import {
  isKeyboardInputTarget,
  isOverlayElementFocused,
} from "~/components/maps/editor/hooks/drag-utils";
import type { useEditorSelectionState, useEditorToolState } from "./state";

export interface EditorKeyState {
  editor: ReturnType<typeof useMapEditor>;
  importer: ReturnType<typeof useProvinceImporter>;
  handleSubmit: () => void;
  handleRequestExit: () => void;
  activeEditorMode: "view" | "border_edit";
  borderActions: ReturnType<typeof useBorderEditor>[1];
  contextMenu: ReturnType<typeof useEditorSelectionState>["contextMenu"];
  setContextMenu: ReturnType<typeof useEditorSelectionState>["setContextMenu"];
  requestDeleteSelection: () => Promise<void>;
  /** Picks a rail slot (its shortcut letter); the rail decides whether the slot is open */
  selectSlot: (slot: ToolSlotId) => void;
  /** Picks a variant by its direct shortcut (L is Lasso); the rail opens the slot on that variant */
  pickTool: (slot: ToolSlotId, variant: ToolVariant) => void;
  /** Leaves shape editing, asking first when there are unsaved shape changes */
  leaveShape: () => void;
  /** Undo and Redo through History (the viewer's newest saved edit, on the server) */
  undo: () => void;
  redo: () => void;
  setShowGrid: ReturnType<typeof useEditorToolState>["setShowGrid"];
  setShowShortcuts: ReturnType<typeof useEditorToolState>["setShowShortcuts"];
  showShortcuts: boolean;
  vertexEditDirty: boolean;
  /** True while a world sketch or Transform overlay owns pointer/keys on the map. */
  isSketching?: boolean;
  /** Closes an open non-sketching world-building panel (e.g. Trace image) on Escape. */
  closeBuildingTool?: () => boolean;
}

type StateRef = { readonly current: EditorKeyState };

const SLOT_KEYS = shortcutTable();
const VARIANT_KEYS = variantShortcutTable();

/** A variant's direct letter, else a rail slot's letter (no modifier); true when the key was consumed. */
function handleSlotKey(e: KeyboardEvent, k: EditorKeyState, mod: boolean) {
  if (mod || e.altKey) return false;
  const key = e.key.toUpperCase();
  const variant = VARIANT_KEYS[key];
  if (variant) {
    e.preventDefault();
    k.pickTool(variant.slot, variant.variant);
    return true;
  }
  const slot = SLOT_KEYS[key];
  if (!slot) return false;
  e.preventDefault();
  k.selectSlot(slot);
  return true;
}


function handleEscape(k: EditorKeyState) {
  const ed = k.editor;
  if (k.closeBuildingTool?.()) return;
  if (ed.mode === "import-provinces") {
    k.importer.reset();
    ed.setMode("view");
  } else if (ed.mode === "edit-route") {
    ed.cancelRouteEdit();
  } else if (ed.mode !== "view") {
    ed.resetForm();
    ed.clearRouteWaypoints();
    ed.setMode("view");
  } else if (ed.selectedIds.size > 0) {
    ed.clearMultiSelect();
  } else if (ed.selectedFeature) {
    ed.resetForm();
  } else {
    k.handleRequestExit();
  }
}

/** A confirmation dialog or a focused popover/menu/dialog owns the keyboard (Esc closes it, not the tool). */
function isKeyboardOwnedElsewhere(e: KeyboardEvent) {
  return e.defaultPrevented || e.isComposing || isEditorConfirmOpen() || isOverlayElementFocused();
}

function handleBorderEditKey(e: KeyboardEvent, k: EditorKeyState, key: string, mod: boolean) {
  if (mod && (key === "z" || key === "y")) {
    e.preventDefault();
    if (key === "y" || e.shiftKey) k.borderActions.redo();
    else k.borderActions.undo();
    return;
  }
  if (handleSlotKey(e, k, mod)) return;
  if (e.key === "Escape") {
    e.preventDefault();
    k.leaveShape();
  }
}

function handleUndoRedoKey(e: KeyboardEvent, ref: StateRef, key: string) {
  const k = ref.current;
  const ed = k.editor;
  const isRedo = key === "y" || e.shiftKey;
  // An unsaved region reshape: Ctrl+Z must not undo an older server edit underneath it.
  if (ed.mode === "edit-subdivision" && k.vertexEditDirty) return;
  e.preventDefault();
  if (isRedo) k.redo();
  else k.undo();
}

/** Ctrl/Cmd + A / D / J. Returns true when the key was consumed. */
function handleSelectionKey(e: KeyboardEvent, ed: EditorKeyState["editor"], key: string) {
  if (key !== "a" && key !== "d" && key !== "j") return false;
  e.preventDefault();
  if (key === "a") ed.selectAll();
  else if (key === "d") ed.clearMultiSelect();
  else if (ed.selectedFeature) void ed.duplicateFeature(ed.selectedFeature);
  return true;
}

function handleDeleteKey(e: KeyboardEvent, k: EditorKeyState) {
  const ed = k.editor;
  // In drawing/reshaping modes these keys remove the last/hovered vertex instead.
  if (ed.mode !== "view" && !ed.mode.startsWith("edit-")) return;
  if (ed.mode === "edit-subdivision" || ed.mode === "edit-route") return;
  if (ed.selectedIds.size > 0 || ed.selectedFeature) {
    e.preventDefault();
    void k.requestDeleteSelection();
  }
}

/** Escape: close menu, then cancel drawing, clear selection, leave the tool, exit. */
function handleEscapeKey(e: KeyboardEvent, ref: StateRef) {
  if (ref.current.contextMenu) {
    ref.current.setContextMenu(null);
    return;
  }
  // Tool-local handlers (cancel a drag, clear an in-progress polygon) run on the
  // same event; let them go first and only act if none of them claimed it.
  window.setTimeout(() => {
    if (!e.defaultPrevented) handleEscape(ref.current);
  }, 0);
}

/** View toggles and the rail's slot letters. */
function handleQuickKey(e: KeyboardEvent, k: EditorKeyState, key: string) {
  const ed = k.editor;
  const viewActions: Partial<Record<string, () => void>> = {
    "?": () => k.setShowShortcuts(true),
    g: () => k.setShowGrid((v) => !v),
    h: () => ed.setShowGaps(!ed.showGaps),
  };
  const viewAction = viewActions[key];
  if (viewAction) {
    e.preventDefault();
    viewAction();
    return;
  }
  handleSlotKey(e, k, false);
}

function handleEditKey(e: KeyboardEvent, ref: StateRef, key: string, mod: boolean) {
  const k = ref.current;
  if (mod && (key === "z" || key === "y")) {
    handleUndoRedoKey(e, ref, key);
    return;
  }
  if (mod && handleSelectionKey(e, k.editor, key)) return;
  if (e.key === "Delete" || e.key === "Backspace") {
    handleDeleteKey(e, k);
  } else if (e.key === "Escape") {
    handleEscapeKey(e, ref);
  } else if (!mod && !e.altKey) {
    handleQuickKey(e, k, key);
  }
}

function handleKeyDown(e: KeyboardEvent, ref: StateRef) {
  if (isKeyboardOwnedElsewhere(e)) return;
  const k = ref.current;
  const inInput = isKeyboardInputTarget(e.target) || isKeyboardInputTarget(document.activeElement);
  const mod = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();

  if (k.showShortcuts) {
    if (e.key === "Escape" || e.key === "?") {
      e.preventDefault();
      k.setShowShortcuts(false);
    }
  } else if (k.activeEditorMode === "border_edit") {
    if (!inInput) handleBorderEditKey(e, k, key, mod);
  } else if (k.isSketching) {
    // World sketch / Transform owns keyboard shortcuts while active; suppress view-mode delete/redo/slot keys
    if (!inInput && !mod && !e.altKey && e.key === "?") {
      e.preventDefault();
      k.setShowShortcuts(true);
    }
  } else if (mod && key === "s") {
    // Save works inside form fields too.
    e.preventDefault();
    if (k.editor.mode.startsWith("add-") || k.editor.mode.startsWith("edit-")) k.handleSubmit();
  } else if (!inInput) {
    handleEditKey(e, ref, key, mod);
  }
}

/**
 * One window listener, registered once; it reads the latest state through a ref.
 * It owns the rail's slot letters, undo/redo, selection, delete, save, escape and view toggles.
 */
export function useEditorKeyboardShortcuts(state: EditorKeyState) {
  const stateRef = useRef(state);
  // oxlint-disable-next-line -- latest-value ref read by the stable key listener
  stateRef.current = state;

  useEffect(() => {
    const handler = (e: KeyboardEvent) => handleKeyDown(e, stateRef);
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);
}
