/**
 * editor-prefs — Simple localStorage-backed editor preference module.
 *
 * Keeps pure geometry libraries (border-editor.ts) free of localStorage.
 * Read prefs at the call site, not inside the geometry helpers.
 *
 * Keys are prefixed "ixeditor." to avoid collisions.
 */

const PREFS_KEY = "ixeditor-snap-enabled";
const TOLERANCE_KEY = "ixeditor-snap-tolerance";
const SNAP_LAYERS_OFF_KEY = "ixeditor-snap-layers-off";
const DEFAULT_ENABLED = true;
const DEFAULT_TOLERANCE = 0.015; // ~1.7 km at equator

const memoryStore: Record<string, string> = {};
const prefCache = new Map<string, string | null>();
const prefListeners = new Set<() => void>();
let disabledLayersCache: Set<SnapLayerType> | null = null;
let storageBound = false;

function notifyPrefListeners(): void {
  for (const listener of prefListeners) listener();
}

/** Subscribe to live changes in snap/editor preferences (same tab and cross-tab). */
export function subscribeEditorPrefs(listener: () => void): () => void {
  ensureStorageListener();
  prefListeners.add(listener);
  return () => {
    prefListeners.delete(listener);
  };
}

function ensureStorageListener(): void {
  if (storageBound || typeof window === "undefined") return;
  storageBound = true;
  window.addEventListener("storage", (e) => {
    if (!e.key) {
      prefCache.clear();
      disabledLayersCache = null;
      notifyPrefListeners();
    } else if (e.key === PREFS_KEY || e.key === TOLERANCE_KEY || e.key === SNAP_LAYERS_OFF_KEY) {
      prefCache.delete(e.key);
      if (e.key === SNAP_LAYERS_OFF_KEY) disabledLayersCache = null;
      notifyPrefListeners();
    }
  });
}

function readPref(key: string): string | null {
  ensureStorageListener();
  if (prefCache.has(key)) return prefCache.get(key) ?? null;
  try {
    const val =
      typeof localStorage !== "undefined" ? localStorage.getItem(key) : (memoryStore[key] ?? null);
    prefCache.set(key, val);
    return val;
  } catch {
    return null;
  }
}

function writePref(key: string, value: string): void {
  prefCache.set(key, value);
  if (key === SNAP_LAYERS_OFF_KEY) disabledLayersCache = null;
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(key, value);
    }
    memoryStore[key] = value;
  } catch {
    /* quota / private-browsing — silently ignore */
  }
  notifyPrefListeners();
}

export function getSnapEnabled(): boolean {
  const raw = readPref(PREFS_KEY);
  return raw === null ? DEFAULT_ENABLED : raw !== "false";
}

export function setSnapEnabled(enabled: boolean): void {
  writePref(PREFS_KEY, String(enabled));
}

export function getSnapTolerance(): number {
  const n = parseFloat(readPref(TOLERANCE_KEY) ?? "");
  return isNaN(n) || n <= 0 ? DEFAULT_TOLERANCE : n;
}

export function setSnapTolerance(tolerance: number): void {
  writePref(TOLERANCE_KEY, String(tolerance));
}

/** Background layers the editor snaps to. "background" is the landmass, i.e. the coastline. */
export const SNAP_LAYER_TYPES = ["rivers", "lakes", "background", "altitudes", "climate"] as const;
export type SnapLayerType = (typeof SNAP_LAYER_TYPES)[number];

/** Snap layers the user switched off (all layers are on by default). */
export function getDisabledSnapLayers(): Set<SnapLayerType> {
  if (!disabledLayersCache) {
    const off = (readPref(SNAP_LAYERS_OFF_KEY) ?? "").split(",");
    disabledLayersCache = new Set(SNAP_LAYER_TYPES.filter((layer) => off.includes(layer)));
  }
  return new Set(disabledLayersCache);
}

export function setSnapLayerEnabled(layer: SnapLayerType, enabled: boolean): void {
  const off = getDisabledSnapLayers();
  if (enabled) off.delete(layer);
  else off.add(layer);
  writePref(SNAP_LAYERS_OFF_KEY, [...off].join(","));
}

/** The visible layers minus the snap layers the user switched off. */
export function withoutDisabledSnapLayers(visibleLayers: ReadonlySet<string>): Set<string> {
  if (!disabledLayersCache) {
    const off = (readPref(SNAP_LAYERS_OFF_KEY) ?? "").split(",");
    disabledLayersCache = new Set(SNAP_LAYER_TYPES.filter((layer) => off.includes(layer)));
  }
  if (disabledLayersCache.size === 0) return new Set(visibleLayers);
  const off: ReadonlySet<string> = disabledLayersCache;
  return new Set([...visibleLayers].filter((layer) => !off.has(layer)));
}
