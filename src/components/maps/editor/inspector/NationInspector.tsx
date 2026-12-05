"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { MoreHoriz } from "iconoir-react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { UnifiedCountryFlag } from "~/components/shared/flags/UnifiedCountryFlag";
import type { SelectedCountry } from "~/components/maps/core/IxWorldMap";
import { useMapRealm } from "~/components/maps/core/MapRealmContext";
import { useRealmMapDisplay } from "~/components/maps/core/hooks/useRealmMapDisplay";
import { useNotify } from "~/hooks/useNotify";
import { api } from "~/trpc/react";
import { invalidateMapViews } from "../hooks/state/geo-invalidation";
import type { MapEditorOverlayReturnState } from "../hooks/useMapEditorOverlayState";
import { SovereigntyPanel } from "../components/SovereigntyPanel";

const ProvinceGeneratorPanel = dynamic(
  () =>
    import("../components/ProvinceGeneratorPanel").then((m) => m.ProvinceGeneratorPanel),
  { ssr: false }
);
import { WorldSlotTools } from "../components/WorldSlotTools";
import { DeleteNationShapeDialog } from "../building/DeleteNationShapeDialog";
import { InlineTextField } from "./InlineTextField";
import { NationField } from "./NationField";
import type { NationAction } from "../WorldContextItems";
import { NationChanges } from "./NationChanges";
import { TechnicalDetails } from "./TechnicalDetails";
import { InspectorSection as Section } from "./InspectorSection";
import { InspectorHeader } from "./InspectorHeader";
import type { Polygon, MultiPolygon } from "geojson";

interface NationInspectorProps {
  state: MapEditorOverlayReturnState;
  map?: import("maplibre-gl").Map | null;
  nation: SelectedCountry;
  onEditShape: () => void;
  onFlyTo: (lng: number, lat: number) => void;
  /** Set when the viewer reviews this realm's player requests */
  requestRealm: string | null;
  canApproveRequests: boolean;
  onOpenRequest: (requestId: string) => void;
  onReverted?: () => void;
  /** A right-click's ask: the control to open as this inspector mounts */
  intent?: NationAction | null;
  /** Monotonic counter identifying each right-click intent trigger */
  intentSeq?: number;
  /** Clears the one-shot right-click intent once consumed so remounts do not replay it */
  onConsumeIntent?: () => void;
}

/** Opens the colour input's picker (needs the right-click's user activation), else focuses it. */
function openColourPicker(el: HTMLInputElement | null) {
  if (!el) return;
  el.scrollIntoView({ block: "center" });
  try {
    el.showPicker();
  } catch {
    el.focus();
  }
}

const area = (km2: number | null | undefined) =>
  typeof km2 === "number" ? `${Math.round(km2).toLocaleString()} km²` : null;

/** A selected nation: who it is and what you can do with it first, details in sections below. */
export function NationInspector({
  state,
  map,
  nation,
  onEditShape,
  onFlyTo,
  requestRealm,
  canApproveRequests,
  onOpenRequest,
  onReverted,
  intent = null,
  intentSeq = 0,
  onConsumeIntent,
}: NationInspectorProps) {
  const router = useRouter();
  const realm = useMapRealm();
  const display = useRealmMapDisplay();
  const notify = useNotify();
  const utils = api.useUtils();
  const [generatorOpen, setGeneratorOpen] = useState(intent === "generate");
  const [deleteOpen, setDeleteOpen] = useState(intent === "delete");
  const [linkOpenSeq, setLinkOpenSeq] = useState(intent === "link" ? intentSeq || 1 : 0);
  const [handledIntentSeq, setHandledIntentSeq] = useState(intent ? intentSeq : 0);
  const colorInputRef = useRef<HTMLInputElement>(null);

  if (intent && intentSeq !== handledIntentSeq) {
    setHandledIntentSeq(intentSeq);
    if (intent === "generate") setGeneratorOpen(true);
    else if (intent === "delete") setDeleteOpen(true);
    else if (intent === "link") setLinkOpenSeq(intentSeq || 1);
  }

  const runIntentSideEffect = useEffectEvent(() => {
    if (!intent) return;
    if (intent === "edit-shape") onEditShape();
    else if (intent === "recolour") openColourPicker(colorInputRef.current);
    onConsumeIntent?.();
  });
  useEffect(() => {
    if (!intent) return;
    runIntentSideEffect();
  }, [intent, intentSeq]);
  const [pickedColor, setPickedColor] = useState<string | null>(null);
  const { editor, featureDetails, updatePropertiesMutation, isAdmin } = state;
  const { data: syncedIdentity } = api.geoEditor.getNationIdentity.useQuery({
    realm,
    featureId: nation.featureId,
  });
  const canDeleteShape = Boolean(display?.mapPowers?.map_delete_shape);
  const name = syncedIdentity?.name || state.selectedCountryName || nation.displayName;
  const claimed = !!nation.countryId;
  const regionCount = editor.allFeatures.filter((f) => f.type === "subdivision").length;
  const currentFill =
    pickedColor ??
    syncedIdentity?.fillColor ??
    (typeof state.parsedProperties?.fill === "string" && /^#[0-9a-fA-F]{6}$/.test(state.parsedProperties.fill)
      ? state.parsedProperties.fill
      : /^#[0-9a-fA-F]{6}$/.test(nation.fillColor)
        ? nation.fillColor
        : "#4f7cac");
  const syncIdentityMutation = api.geoEditor.syncNationIdentity.useMutation({
    onSuccess: (res) => {
      if (res.fillColor) setPickedColor(res.fillColor);
      invalidateMapViews(utils, { list: true });
      void utils.geoEditor.getNationIdentity.invalidate();
      void utils.geoEditor.mapHistory.invalidate();
      void utils.geoEditor.mapUndoState.invalidate();
      notify.success(`Synced identity for “${res.name}”`);
    },
    onError: (err) => notify.error("Could not update nation identity", err.message),
  });
  const save = (patch: {
    displayName?: string;
    wikiPageTitle?: string | null;
    properties?: Record<string, string | number | boolean | null>;
  }) => updatePropertiesMutation.mutateAsync({ featureId: nation.featureId, realm, ...patch });
  const linked = state.countries?.find((c) => c.id === nation.countryId);

  return (
    <div className="pb-6">
      <InspectorHeader
        title={name}
        kind={area(featureDetails?.areaSqKm) ?? ""}
        badge={<Badge variant={claimed ? "success" : "warning"}>{claimed ? "Claimed" : "Unclaimed"}</Badge>}
        art={
          claimed ? (
            <span className="relative h-6 w-9 shrink-0 overflow-hidden rounded-xs">
              <UnifiedCountryFlag countryName={name} fitContainer objectFit="cover" className="h-full w-full" />
            </span>
          ) : undefined
        }
      />

      {/* One action and the menu: three buttons do not fit the 320px inspector */}
      <div className="flex items-center gap-2 p-3">
        <Button className="min-w-0 flex-1" onClick={onEditShape}>
          Edit shape
        </Button>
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
              <>
                <DropdownMenuItem onSelect={() => setGeneratorOpen(true)}>Generate regions…</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => editor.setMode("import-provinces")}>Import regions…</DropdownMenuItem>
              </>
            )}
            {isAdmin && (
              <DropdownMenuItem onSelect={() => router.push(`/admin/geography?featureId=${nation.featureId}`)}>
                Manage database record
              </DropdownMenuItem>
            )}
            {canDeleteShape && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className="text-destructive focus:text-destructive"
                  onSelect={() => setDeleteOpen(true)}
                >
                  Delete nation shape…
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <DeleteNationShapeDialog
        open={deleteOpen && canDeleteShape}
        onOpenChange={setDeleteOpen}
        realm={realm}
        featureId={nation.featureId}
        displayName={name}
        onDeleted={() => state.handleMapSelect(null)}
      />

      {generatorOpen && (
        <div className="px-3 pb-3">
          <ProvinceGeneratorPanel
            countryGeometry={(editor.countryGeo?.geometry as Polygon | MultiPolygon | null) ?? null}
            countryId={nation.countryId ?? ""}
            map={map ?? state.mapInstance}
            onClose={() => setGeneratorOpen(false)}
          />
        </div>
      )}

      <Section title="Identity" defaultOpen>
        {syncedIdentity?.canEditNameAndFlag === false ? (
          <div className="space-y-1.5 py-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-footnote text-label-secondary">Nation name</span>
              <span className="text-footnote text-label font-medium">{name}</span>
            </div>
            {syncedIdentity.flag && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-footnote text-label-secondary">Flag URL</span>
                <span className="text-caption-1 text-label-tertiary max-w-44 truncate">
                  {syncedIdentity.flag}
                </span>
              </div>
            )}
            <p className="text-caption-1 text-label-tertiary">
              Claimed nation name and flag can only be changed by the nation owner, realm founder, or a site admin.
            </p>
          </div>
        ) : (
          <>
            <InlineTextField
              key={`name:${name}`}
              label={claimed ? "Nation & shape name" : "Shape name"}
              value={name}
              onCommit={(nextName) =>
                syncIdentityMutation.mutateAsync({
                  realm,
                  featureId: nation.featureId,
                  name: nextName,
                })
              }
            />
            {claimed && (
              <InlineTextField
                key={`flag:${syncedIdentity?.flag ?? ""}`}
                label="Flag URL"
                value={syncedIdentity?.flag ?? ""}
                placeholder="https://… or /images/…"
                onCommit={(flag) =>
                  syncIdentityMutation.mutateAsync({
                    realm,
                    featureId: nation.featureId,
                    flag: flag.trim() || null,
                  })
                }
              />
            )}
          </>
        )}
        <div className="flex items-center justify-between gap-2 py-1">
          <label htmlFor="nation-map-color" className="text-footnote text-label-secondary">
            Map colour
          </label>
          <div className="flex items-center gap-2">
            <input
              id="nation-map-color"
              ref={(el) => {
                colorInputRef.current = el;
                if (el && intent === "recolour") openColourPicker(el);
              }}
              type="color"
              aria-label="Map colour"
              value={currentFill}
              disabled={syncIdentityMutation.isPending}
              onChange={(e) => setPickedColor(e.target.value)}
              onBlur={() => {
                if (pickedColor && pickedColor !== syncedIdentity?.fillColor) {
                  syncIdentityMutation.mutate({
                    realm,
                    featureId: nation.featureId,
                    fillColor: pickedColor,
                  });
                }
              }}
              className="border-separator bg-surface h-7 w-9 cursor-pointer rounded-xs border p-0.5"
            />
            <span className="text-caption-1 text-label-secondary font-mono uppercase">
              {currentFill}
            </span>
          </div>
        </div>
        <NationField
          key={linkOpenSeq}
          defaultOpen={linkOpenSeq > 0}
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

      <NationChanges
        realm={realm}
        realmSlug={display?.realmSlug ?? null}
        nation={{ featureId: nation.featureId, layerId: featureDetails?.id ?? null, countryId: nation.countryId }}
        requestRealm={requestRealm}
        canApprove={canApproveRequests}
        onOpenRequest={onOpenRequest}
        onReverted={onReverted}
      />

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
            onDeleted={() => state.handleMapSelect(null)}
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
