"use client";

import { useCallback, useState } from "react";
import dynamic from "next/dynamic";
import { useMapRealm } from "~/components/maps/core/MapRealmContext";
import type { SyncSheetTab } from "./SyncControlSheet";

const SyncControlSheet = dynamic(
  () => import("./SyncControlSheet").then((m) => m.SyncControlSheet),
  { ssr: false }
);

/** Manages Batch 5 (Sync and control) sheet state for `MapEditorOverlay`. */
export function useEditorSync() {
  const realm = useMapRealm();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<SyncSheetTab>("facts");

  const openSheet = useCallback((nextTab: SyncSheetTab) => {
    setTab(nextTab);
    setOpen(true);
  }, []);

  const sheet = open ? (
    <SyncControlSheet open={open} onOpenChange={setOpen} initialTab={tab} realm={realm} />
  ) : null;

  return { openSheet, sheet };
}
