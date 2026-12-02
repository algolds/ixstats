/**
 * The outline's remembered view choices, kept per browser: which sections are folded, and whether the whole
 * outline is collapsed. Storage can be missing or blocked, so every access degrades to the default.
 */

const FOLDED_KEY = "ixeditor-outline-folded";
const COLLAPSED_KEY = "ixeditor-outline-collapsed";

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null): void {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // Storage is unavailable: the choice lasts for this view only
  }
}

/** The ids of the outline sections the viewer has folded. */
export function readFolded(): Set<string> {
  const raw = read(FOLDED_KEY);
  if (!raw) return new Set();
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((id): id is string => typeof id === "string"));
  } catch {
    return new Set();
  }
}

export function writeFolded(ids: Set<string>): void {
  write(FOLDED_KEY, JSON.stringify([...ids]));
}

/** Whether the whole outline is collapsed to its strip. */
export function readOutlineCollapsed(): boolean {
  return read(COLLAPSED_KEY) === "1";
}

export function writeOutlineCollapsed(on: boolean): void {
  write(COLLAPSED_KEY, on ? "1" : "0");
}
