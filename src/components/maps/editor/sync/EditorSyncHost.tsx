"use client";

import { useCallback, useState } from "react";
import { useMapRealm } from "~/components/maps/core/MapRealmContext";
import { SyncControlSheet, type SyncSheetTab } from "./SyncControlSheet";

/** Manages Batch 5 (Sync and control) sheet state for `MapEditorOverlay`. */
export function useEditorSync() {
  const realm = useMapRealm();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<SyncSheetTab>("facts");

  const openSheet = useCallback((nextTab: SyncSheetTab) => {
    setTab(nextTab);
    setOpen(true);
  }, []);

  const sheet = (
    <SyncControlSheet open={open} onOpenChange={setOpen} initialTab={tab} realm={realm} />
  );

  return { openSheet, sheet };
}
