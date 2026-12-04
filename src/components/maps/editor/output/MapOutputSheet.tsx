"use client";

import { useState } from "react";
import { SegmentedControl } from "~/components/ui/segmented-control";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "~/components/ui/sheet";
import { api } from "~/trpc/react";
import { DEFAULT_REALM_STYLES } from "~/lib/maps/realm-map-styles";
import { EmbedUrlsTab } from "./EmbedUrlsTab";
import { MapStylesTab } from "./MapStylesTab";
import { PrintExportTab } from "./PrintExportTab";

export type OutputSheetTab = "styles" | "export" | "embed";

interface MapOutputSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialTab: OutputSheetTab;
  realm: string | undefined;
  canEdit: boolean;
  selectedNation?: { id: string; name: string } | null;
  getCurrentBBox: () => [number, number, number, number] | null;
}

const TABS = [
  { value: "styles", label: "Styles" },
  { value: "export", label: "Print export" },
  { value: "embed", label: "Embed & URLs" },
] as const;

function MapOutputSheetBody({
  initialTab,
  realm,
  canEdit,
  selectedNation,
  getCurrentBBox,
}: Omit<MapOutputSheetProps, "open" | "onOpenChange">) {
  const visibleTabs = canEdit ? TABS : TABS.filter((t) => t.value === "embed");
  const [chosenTab, setChosenTab] = useState<OutputSheetTab>(canEdit ? initialTab : "embed");
  const tab: OutputSheetTab = canEdit ? chosenTab : "embed";
  const { data } = api.geoEditor.listMapStyles.useQuery({ realm });

  const styles = data?.styles ?? [...DEFAULT_REALM_STYLES];
  const defaultStyleId = data?.defaultStyleId ?? "political";
  const realmSlug = data?.realmSlug ?? realm ?? "ixnay";
  const realmName = data?.realmName ?? "World Map";

  return (
    <div className="space-y-4">
      {visibleTabs.length > 1 && (
        <SegmentedControl
          aria-label="Map output section"
          size="sm"
          options={visibleTabs}
          value={tab}
          onValueChange={setChosenTab}
        />
      )}

      {tab === "styles" && (
        <MapStylesTab
          realm={realm}
          styles={styles}
          savedStyleIds={data?.savedStyleIds}
          defaultStyleId={defaultStyleId}
          canEdit={canEdit}
        />
      )}

      {tab === "export" && (
        <PrintExportTab
          key={`${realmSlug}-${defaultStyleId}`}
          realmSlug={realmSlug}
          realmName={realmName}
          styles={styles}
          defaultStyleId={defaultStyleId}
          getCurrentBBox={getCurrentBBox}
        />
      )}

      {tab === "embed" && (
        <EmbedUrlsTab
          key={`${realmSlug}-${defaultStyleId}`}
          realmSlug={realmSlug}
          styles={styles}
          defaultStyleId={defaultStyleId}
          selectedNation={selectedNation}
        />
      )}
    </div>
  );
}

/**
 * Map Output sheet (Batch 4): saved realm map styles, print-quality exports (PNG/SVG/PDF),
 * permanent always-current image URLs, and WikiOS live embeds.
 */
export function MapOutputSheet({
  open,
  onOpenChange,
  initialTab,
  realm,
  canEdit,
  selectedNation,
  getCurrentBBox,
}: MapOutputSheetProps) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-lg">
        <SheetHeader className="pb-3">
          <SheetTitle>Map styles, export &amp; embeds</SheetTitle>
          <SheetDescription>
            Manage saved styles, export print-ready posters and atlas pages, or copy permanent URLs
            and WikiOS embeds.
          </SheetDescription>
        </SheetHeader>
        {open && (
          <MapOutputSheetBody
            key={initialTab}
            initialTab={initialTab}
            realm={realm}
            canEdit={canEdit}
            selectedNation={selectedNation}
            getCurrentBBox={getCurrentBBox}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}
