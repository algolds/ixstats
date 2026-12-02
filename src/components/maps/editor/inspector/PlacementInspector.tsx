"use client";

import { Button } from "~/components/ui/button";
import { Label } from "~/components/ui/label";
import { OptionSelect } from "~/components/maps/shared/OptionSelect";
import { api } from "~/trpc/react";
import { useMapRealm } from "~/components/maps/core/MapRealmContext";
import type { CityFormData, POIFormData, SubdivisionFormData } from "~/hooks/map-editor/editor-types";
import {
  FEATURE_FIELDS,
  pickFieldValues,
  placementBlocker,
  type FieldValues,
  type FormKind,
} from "~/lib/maps/editor/feature-fields";
import { WikiLinkWizard } from "../WikiLinkWizard";
import { getFeatureIcon } from "../components/featureTypeIcons";
import type { MapEditorInstance } from "../types/editor-state";
import { FeatureFields } from "./FeatureFields";
import { InspectorHeader } from "./InspectorHeader";

const TITLES: Record<FormKind, string> = {
  city: "New city",
  subdivision: "New region",
  poi: "New place",
  peak: "New peak",
  river: "New river",
  lake: "New lake",
};

/** The form being placed, as field values, with a setter that patches it. */
function placementForm(editor: MapEditorInstance, kind: FormKind) {
  const forms = {
    city: [editor.cityForm, (p: FieldValues) => editor.setCityForm((f) => ({ ...f, ...p }) as CityFormData)],
    subdivision: [
      editor.subdivisionForm,
      (p: FieldValues) => editor.setSubdivisionForm((f) => ({ ...f, ...p }) as SubdivisionFormData),
    ],
    poi: [editor.poiForm, (p: FieldValues) => editor.setPOIForm((f) => ({ ...f, ...p }) as POIFormData)],
    peak: [editor.peakForm, (p: FieldValues) => editor.setPeakForm((f) => ({ ...f, ...p }))],
    river: [editor.riverForm, (p: FieldValues) => editor.setRiverForm((f) => ({ ...f, ...p }))],
    lake: [editor.lakeForm, (p: FieldValues) => editor.setLakeForm((f) => ({ ...f, ...p }))],
  } as const;
  const [form, patch] = forms[kind];
  return {
    form: form as object & {
      name?: string;
      wikiPageTitle?: string;
      wikiSource?: string | null;
      subdivisionId?: string;
    },
    patch,
  };
}

const SUBMIT: Record<FormKind, (editor: MapEditorInstance) => void> = {
  city: (e) => void e.submitCity(),
  subdivision: (e) => void e.submitSubdivision(),
  poi: (e) => void e.submitPOI(),
  peak: (e) => void e.submitPeak(),
  river: (e) => void e.submitRiver(),
  lake: (e) => void e.submitLake(),
};

/** The terrain under a freshly placed point: elevation zone and climate. */
function TerrainSummary({ coords }: { coords: [number, number] }) {
  const realm = useMapRealm();
  const { data, isFetching } = api.geoCore.getPointInfo.useQuery(
    { lng: coords[0], lat: coords[1], realm },
    { staleTime: 5 * 60_000 }
  );
  if (isFetching) return <p className="text-label-secondary text-footnote">Reading the terrain…</p>;
  const elevation = data?.elevation as { zoneName?: string | null; elevationMeters?: number | null } | null | undefined;
  const climate = data?.climate as { climateName?: string | null } | null | undefined;
  const metres = elevation?.elevationMeters;
  const parts = [
    elevation?.zoneName,
    typeof metres === "number" ? `${Math.round(metres).toLocaleString()} m` : null,
    climate?.climateName,
  ].filter(Boolean);
  return parts.length > 0 ? <p className="text-label-secondary text-footnote">{parts.join(" · ")}</p> : null;
}

/** Placing a new feature: its fields, where it falls, and Add (nothing is saved until then). */
export function PlacementInspector({ editor, kind }: { editor: MapEditorInstance; kind: FormKind }) {
  const { form, patch } = placementForm(editor, kind);
  const coords = editor.pendingCoordinates;
  const blocker = placementBlocker(kind, form, {
    coordinates: coords,
    geometry: editor.pendingGeometry,
  });
  const regions = editor.allFeatures.filter((f) => f.type === "subdivision");
  const Icon = getFeatureIcon(kind);
  const cancel = () => {
    editor.resetForm();
    editor.setMode("view");
  };

  return (
    <div>
      <InspectorHeader icon={<Icon className="h-4 w-4" />} title={TITLES[kind]} kind="Not saved yet" onClose={cancel} />
      <div className="space-y-3 p-3">
        {coords && <TerrainSummary coords={coords} />}
        <FeatureFields
          fields={FEATURE_FIELDS[kind]}
          values={pickFieldValues(kind, form)}
          onChange={(key, value) => patch({ [key]: value })}
          disabled={editor.isMutating}
        />
        {kind === "city" && regions.length > 0 && (
          <div className="space-y-1">
            <Label className="text-subhead">Region</Label>
            <OptionSelect
              aria-label="Region"
              value={form.subdivisionId ?? ""}
              onValueChange={(subdivisionId) => patch({ subdivisionId: subdivisionId || undefined })}
              options={[
                { value: "", label: "None" },
                ...regions.map((r) => ({ value: r.id, label: r.name || "Untitled" })),
              ]}
            />
          </div>
        )}
        <div className="space-y-1">
          <Label className="text-subhead">Wiki article</Label>
          <WikiLinkWizard
            value={form.wikiPageTitle}
            wikiSource={form.wikiPageTitle ? (form.wikiSource ?? undefined) : undefined}
            onChange={(wikiPageTitle, wikiSource) =>
              patch({
                wikiPageTitle: wikiPageTitle || undefined,
                wikiSource: wikiPageTitle ? (wikiSource ?? "ixwiki") : undefined,
              })
            }
            currentCoords={coords ?? undefined}
            placeholder="Search wiki articles…"
          />
        </div>
        {editor.mutationError && <p className="text-destructive text-footnote">{editor.mutationError}</p>}
        <div className="flex items-center justify-end gap-2 pt-1">
          {blocker && <span className="text-label-secondary text-footnote mr-auto">{blocker}</span>}
          <Button variant="ghost" onClick={cancel}>
            Cancel
          </Button>
          <Button onClick={() => SUBMIT[kind](editor)} disabled={!!blocker || editor.isMutating}>
            Add
          </Button>
        </div>
      </div>
    </div>
  );
}
