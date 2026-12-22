"use client";

import { useSyncExternalStore } from "react";
import type { WikiHeroVariant } from "./types";

const STORAGE_KEY = "wikios:heroVariant";
const DEFAULT_VARIANT: WikiHeroVariant = "sculpted-emblem";

function readVariant(): WikiHeroVariant {
  try {
    return localStorage.getItem(STORAGE_KEY) === "editorial-masthead"
      ? "editorial-masthead"
      : DEFAULT_VARIANT;
  } catch {
    return DEFAULT_VARIANT;
  }
}

const subscribe = () => () => {};

/**
 * The main page's hero as a reader stored it (nothing offers the choice any more). The server and the
 * hydrating pass render the default, and the stored choice applies right after hydration.
 */
export function useHeroVariant(): WikiHeroVariant {
  return useSyncExternalStore(subscribe, readVariant, () => DEFAULT_VARIANT);
}
