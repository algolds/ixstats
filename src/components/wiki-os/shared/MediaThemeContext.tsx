"use client";
// Hook for WikiOS dynamic & theme-compliant image/media switching.
// Canonical modes: Auto (Adaptive), Plinth (Frosted Plate).

import { useSyncExternalStore } from "react";
import {
  MEDIA_THEME_EVENT_NAME,
  getStoredMediaThemeMode,
  mediaThemeAttributes,
  setStoredMediaThemeMode,
} from "~/lib/wiki-os/transformers/media-theme";

function subscribeToMediaThemeMode(onChange: () => void): () => void {
  window.addEventListener(MEDIA_THEME_EVENT_NAME, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(MEDIA_THEME_EVENT_NAME, onChange);
    window.removeEventListener("storage", onChange);
  };
}

const serverMediaThemeMode = (): "auto" | "plinth" => "auto";

/**
 * The reader's media mode, how to change it, and the attributes the stylesheet themes a picture by. The
 * server cannot read the mode, so the server render and the hydrating one are "auto" and React re-renders
 * with the stored mode once hydrated (reading it while rendering gave the client something other than the
 * server's HTML). Both functions are module-level, so they are safe in dependency lists.
 */
export function useWikiMediaTheme() {
  const mediaThemeMode = useSyncExternalStore(
    subscribeToMediaThemeMode,
    getStoredMediaThemeMode,
    serverMediaThemeMode
  );
  return {
    mediaThemeMode,
    setMediaThemeMode: setStoredMediaThemeMode,
    getImageAttributes: mediaThemeAttributes,
  };
}
