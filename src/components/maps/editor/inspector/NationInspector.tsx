"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { MoreHoriz } from "iconoir-react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "~/components/ui/collapsible";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { UnifiedCountryFlag } from "~/components/shared/flags/UnifiedCountryFlag";
import type { SelectedCountry } from "~/components/maps/core/IxWorldMap";
import { useMapRealm } from "~/components/maps/core/MapRealmContext";
import type { MapEditorOverlayReturnState } from "../hooks/useMapEditorOverlayState";
import { ProvinceGeneratorPanel } from "../components/ProvinceGeneratorPanel";
import { SovereigntyPanel } from "../components/SovereigntyPanel";
import { WorldSlotTools } from "../components/WorldSlotTools";
import { InlineTextField } from "./InlineTextField";
import { NationField } from "./NationField";
import { TechnicalDetails } from "./TechnicalDetails";
import type { Polygon, MultiPolygon } from "geojson";

interface NationInspectorProps {
  state: MapEditorOverlayReturnState;
  nation: SelectedCountry;
  onEditShape: () => void;
  onFlyTo: (lng: number, lat: number) => void;
}

function Section({ title, defaultOpen, children }: { title: string; defaultOpen?: boolean; children: React.ReactNode }) {
  return (
    <Collapsible defaultOpen={defaultOpen} className="border-separator border-t">
      <CollapsibleTrigger asChild>
        <Button variant="ghost" className="text-headline w-full justify-start rounded-none px-3">
          {title}
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-3 px-3 pb-3">{children}</CollapsibleContent>
    </Collapsible>
  );
}

const area = (km2: number | null | undefined) =>
  typeof km2 === "number" ? `${Math.round(km2).toLocaleString()} km²` : null;

/** A selected nation: who it is and what you can do with it first, details in sections below. */
export function NationInspector({ state, nation, onEditShape, onFlyTo }: NationInspectorProps) {
  const router = useRouter();
  const realm = useMapRealm();
  const [generatorOpen, setGeneratorOpen] = useState(false);
  const { editor, featureDetails, updatePropertiesMutation, isAdmin } = state;
  const name = state.selectedCountryName || nation.displayName;
  const claimed = !!nation.countryId;
  const regionCount = editor.allFeatures.filter((f) => f.type === "subdivision").length;
  const save = (patch: { displayName?: string; wikiPageTitle?: string | null; properties?: Record<string, string | number | boolean | null> }) =>
    updatePropertiesMutation.mutateAsync({ featureId: nation.featureId, realm, ...patch });
  const linked = state.countries?.find((c) => c.id === nation.countryId);

  return (
    <div className="pb-6">
      <header className="flex items-center gap-3 p-3">
        {claimed && (
          <span className="rounded-xs relative h-6 w-9 shrink-0 overflow-hidden">
            <UnifiedCountryFlag countryName={name} fitContainer objectFit="cover" className="h-full w-full" />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <h2 className="text-headline text-label truncate">{name}</h2>
          <p className="text-footnote text-label-secondary flex items-center gap-2">
            <Badge variant={claimed ? "success" : "warning"}>{claimed ? "Claimed" : "Unclaimed"}</Badge>
            {area(featureDetails?.areaSqKm)}
          </p>
        </div>
      </header>

      <div className="flex items-center gap-2 px-3 pb-3">
        <Button onClick={onEditShape}>Edit shape</Button>
        {claimed && (
          <Button variant="outline" onClick={() => setGeneratorOpen((v) => !v)}>
            Generate regions
          </Button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label="More nation actions">
              <MoreHoriz aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => onFlyTo(nation.centroidLng, nation.centroidLat)}>
              Zoom to nation
            </DropdownMenuItem>
            {claimed && (
              <DropdownMenuItem onSelect={() => editor.setMode("import-provinces")}>Import regions…</DropdownMenuItem>
            )}
            {isAdmin && (
              <DropdownMenuItem onSelect={() => router.push(`/admin/geography?featureId=${nation.featureId}`)}>
                Manage database record
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {generatorOpen && (
        <div className="px-3 pb-3">
          <ProvinceGeneratorPanel
            countryGeometry={(editor.countryGeo?.geometry as Polygon | MultiPolygon | null) ?? null}
            countryId={nation.countryId ?? ""}
            onClose={() => setGeneratorOpen(false)}
          />
        </div>
      )}

      <Section title="Identity" defaultOpen>
        <InlineTextField
          key={`name:${nation.displayName}`}
          label="Shape name"
          value={nation.displayName}
          onCommit={(displayName) => save({ displayName })}
        />
        <NationField
          value={linked ? { id: linked.id, name: linked.name } : null}
          nations={(state.countries ?? []).map((c) => ({ id: c.id, name: c.name }))}
          busy={state.assignMutation.isPending || state.createCountryFromShapePending}
          onLink={(countryId) => state.assignMutation.mutate({ featureId: nation.featureId, countryId, realm })}
          onUnlink={() => void state.handleUnlink(nation.featureId)}
          onCreate={state.createCountryFromShapeAction}
        />
        {claimed && (
          <InlineTextField
            key={`wiki:${featureDetails?.wikiPageTitle ?? ""}`}
            label="Wiki article"
            value={featureDetails?.wikiPageTitle ?? ""}
            placeholder="Article title"
            onCommit={(title) => save({ wikiPageTitle: title || null })}
          />
        )}
      </Section>

      {claimed && (
        <Section title={`Regions · ${regionCount}`}>
          <p className="text-footnote text-label-secondary">
            {regionCount === 0
              ? "No regions yet. Generate them, import them, or draw one with Draw region."
              : "Pick a region in the outline to edit it."}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => setGeneratorOpen(true)}>
              Generate regions
            </Button>
            <Button variant="ghost" size="sm" onClick={() => editor.setMode("import-provinces")}>
              Import regions…
            </Button>
          </div>
        </Section>
      )}

      {claimed && (
        <Section title="Sovereignty">
          <SovereigntyPanel {...state} />
        </Section>
      )}

      {claimed && nation.countryId && (
        <Section title="Slot settings">
          <WorldSlotTools
            countryId={nation.countryId}
            countryName={name}
            onDeleted={() => state.setMapSelectedCountry(null)}
          />
        </Section>
      )}

      {isAdmin && (
        <div className="border-separator border-t">
          <TechnicalDetails
            nation={nation}
            details={featureDetails ?? null}
            properties={state.parsedProperties}
            onSaveProperties={(properties) => save({ properties })}
          />
        </div>
      )}
    </div>
  );
}
