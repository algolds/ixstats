"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";
import { Button } from "~/components/ui/button";
import { realmMapEditorHref } from "~/lib/maps/realm-world-editor";
import { ManageSection } from "./ManageSection";

const noSubscribe = () => () => undefined;

/** `?mapImportJob=<id>`: an import started from the realm's wiki panel ("Import this map"). */
function useMapImportJobParam(): string | null {
  return useSyncExternalStore(
    noSubscribe,
    () => new URLSearchParams(window.location.search).get("mapImportJob"),
    () => null
  );
}

/**
 * Map import (founder and officers with the Map power) happens in the map editor's Import flow; this section links
 * there, carrying an import started from the realm's wiki panel.
 */
export function MapImportSection({ slug }: { slug: string }) {
  const jobId = useMapImportJobParam();
  const href = `${realmMapEditorHref(slug)}&import${jobId ? `&mapImportJob=${encodeURIComponent(jobId)}` : ""}`;
  return (
    <ManageSection
      id="map-import"
      title="Map import"
      description="Bring the realm's borders in from a flat-colour map image, an SVG or GeoJSON. Nothing is written until you review the changes and apply them, and an applied import can be rolled back."
    >
      <Button asChild>
        <Link href={href}>{jobId ? "Continue the import in the map editor" : "Import in the map editor"}</Link>
      </Button>
    </ManageSection>
  );
}
