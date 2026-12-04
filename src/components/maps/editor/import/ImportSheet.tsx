"use client";

import { useState } from "react";
import nextDynamic from "next/dynamic";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Button } from "~/components/ui/button";
import { RadioCard, RadioCardGroup } from "~/components/ui/radio-card";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "~/components/ui/sheet";

const RealmMapImportWizard = nextDynamic(
  () => import("~/app/admin/maps/_components/map-import/RealmMapImportWizard").then((m) => m.RealmMapImportWizard),
  { ssr: false, loading: () => <p className="text-label-secondary text-footnote">Loading…</p> }
);

type ImportKind = "borders" | "regions" | "geojson";

/** Whether the Import sheet is open lives in the address (`&import`), so Manage and the wiki panel can link to it. */
export function useImportParam() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const set = (open: boolean) => {
    const next = new URLSearchParams(params.toString());
    if (open) next.set("import", "");
    else {
      next.delete("import");
      next.delete("mapImportJob");
    }
    router.replace(`${pathname}?${next.toString().replace(/=(&|$)/g, "$1")}`);
  };
  return {
    open: params.has("import"),
    jobId: params.get("mapImportJob"),
    show: () => set(true),
    hide: () => set(false),
  };
}

interface ImportSheetProps {
  /** The realm whose borders can be imported; null where the viewer cannot import them */
  realmId: string | null;
  /** The nation a region import goes into; null in the world editor until one is selected */
  nationName: string | null;
  onImportRegions: () => void;
  onImportGeoJSON: () => void;
}

/**
 * One Import flow: the realm's borders (analysed in the background, matched, previewed and applied, with rollback),
 * a nation's regions (the region importer), or cities and regions from a GeoJSON file.
 */
export function ImportSheet({ realmId, nationName, onImportRegions, onImportGeoJSON }: ImportSheetProps) {
  const param = useImportParam();
  const [chosenKind, setChosenKind] = useState<ImportKind | null>(null);
  const defaultKind: ImportKind = param.jobId || (realmId && !nationName) ? "borders" : nationName ? "regions" : "borders";
  const kind: ImportKind =
    chosenKind && ((chosenKind === "borders" && !!realmId) || (chosenKind !== "borders" && !!nationName))
      ? chosenKind
      : defaultKind;
  const startNationImport = (run: () => void) => {
    param.hide();
    run();
  };

  return (
    <Sheet open={param.open} onOpenChange={(open) => (open ? param.show() : param.hide())}>
      <SheetContent className="overflow-y-auto" size="wide">
        <SheetHeader>
          <SheetTitle>Import</SheetTitle>
          <SheetDescription>Nothing is written until you review the changes and apply them.</SheetDescription>
        </SheetHeader>
        <div className="space-y-4 p-4">
          <RadioCardGroup aria-label="What to import" value={kind} onValueChange={(v) => setChosenKind(v as ImportKind)} columns={3}>
            <RadioCard value="borders" title="The realm's borders" description="From a flat-colour image, an SVG or GeoJSON" disabled={!realmId} />
            <RadioCard value="regions" title="A nation's regions" description={nationName ? `Into ${nationName}` : "Select a nation first"} disabled={!nationName} />
            <RadioCard value="geojson" title="Cities and regions" description="From a GeoJSON file, into the selected nation" disabled={!nationName} />
          </RadioCardGroup>
          {kind === "borders" && realmId && <RealmMapImportWizard realmId={realmId} initialJobId={param.jobId} />}
          {kind === "regions" && nationName && (
            <Button onClick={() => startNationImport(onImportRegions)}>Choose a file for {nationName}</Button>
          )}
          {kind === "geojson" && nationName && (
            <Button onClick={() => startNationImport(onImportGeoJSON)}>Choose a GeoJSON file</Button>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
