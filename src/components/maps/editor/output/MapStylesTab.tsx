"use client";

import { useState } from "react";
import { Check, EditPencil, Plus, Refresh, Trash } from "iconoir-react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { FacetList, FacetRow } from "~/components/ui/facet-list";
import { Input } from "~/components/ui/input";
import { Switch } from "~/components/ui/switch";
import { ValueSelect } from "~/components/ui/value-select";
import { useNotify } from "~/hooks/useNotify";
import { api } from "~/trpc/react";
import {
  DEFAULT_REALM_STYLES,
  MAP_STYLE_FONTS,
  MAP_STYLE_PRESETS,
  type MapStyleFont,
  type MapStylePreset,
  type RealmMapStyle,
} from "~/lib/maps/realm-map-styles";

interface MapStylesTabProps {
  realm: string | undefined;
  styles: RealmMapStyle[];
  savedStyleIds?: readonly string[];
  defaultStyleId: string;
  canEdit: boolean;
}

const BUILTIN_IDS = new Set(DEFAULT_REALM_STYLES.map((s) => s.id));

const LAYER_OPTIONS: ReadonlyArray<readonly [string, string]> = [
  ["background", "Landmass"],
  ["political", "Nations"],
  ["subdivisions", "Regions"],
  ["altitudes", "Elevation"],
  ["climate", "Climate"],
  ["rivers", "Rivers"],
  ["lakes", "Lakes"],
  ["icecaps", "Ice caps"],
  ["cities", "Cities"],
  ["labels", "Labels"],
];

const FONT_LABELS: Record<MapStyleFont, string> = {
  sans: "Sans-serif",
  serif: "Classic serif",
  display: "Atlas display",
  mono: "Monospace",
};

const PRESET_LABELS: Record<MapStylePreset, string> = {
  political: "Political",
  physical: "Physical",
  regional: "Regional",
  custom: "Custom",
};

function slugifyStyleId(name: string, takenIds: ReadonlySet<string>): string {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 32) || "custom-style";
  if (!takenIds.has(base)) return base;
  for (let i = 2; i < 100; i++) {
    const candidate = `${base}-${i}`;
    if (!takenIds.has(candidate)) return candidate;
  }
  return `${base}-${Date.now().toString(36).slice(-4)}`;
}

function createBlankStyle(): RealmMapStyle {
  const base = DEFAULT_REALM_STYLES[0]!;
  return {
    ...base,
    id: "",
    name: "",
    preset: "custom",
    layers: [...base.layers],
    palette: { ...base.palette },
  };
}

/**
 * Saved map styles manager (Batch 4): browse presets, pick the realm's default view on `/maps`,
 * and create or customise palettes, label fonts, and default layer sets.
 */
export function MapStylesTab({
  realm,
  styles,
  savedStyleIds,
  defaultStyleId,
  canEdit,
}: MapStylesTabProps) {
  const notify = useNotify();
  const utils = api.useUtils();
  const [editing, setEditing] = useState<RealmMapStyle | null>(null);
  const [isNew, setIsNew] = useState(false);
  const savedSet = new Set(savedStyleIds ?? []);

  const invalidate = () => {
    void utils.geoEditor.listMapStyles.invalidate();
    void utils.realms.map.display.invalidate();
  };

  const saveStyle = api.geoEditor.saveMapStyle.useMutation({
    onSuccess: () => {
      notify.success("Map style saved");
      setEditing(null);
      setIsNew(false);
      invalidate();
    },
    onError: (err) => notify.error("Could not save style", err.message),
  });

  const setDefault = api.geoEditor.setDefaultMapStyle.useMutation({
    onSuccess: () => {
      notify.success("Default realm style updated", "The /maps view now opens with this style.");
      invalidate();
    },
    onError: (err) => notify.error("Could not update default style", err.message),
  });

  const deleteStyle = api.geoEditor.deleteMapStyle.useMutation({
    onSuccess: () => {
      notify.success("Style removed");
      invalidate();
    },
    onError: (err) => notify.error("Could not remove style", err.message),
  });

  const startEdit = (style: RealmMapStyle) => {
    setIsNew(false);
    setEditing({ ...style, layers: [...style.layers], palette: { ...style.palette } });
  };

  const startCreate = () => {
    setIsNew(true);
    setEditing(createBlankStyle());
  };

  const toggleLayer = (layer: string) => {
    if (!editing) return;
    const has = editing.layers.includes(layer);
    if (has && editing.layers.length <= 1) return;
    const next = has ? editing.layers.filter((l) => l !== layer) : [...editing.layers, layer];
    setEditing({ ...editing, layers: next });
  };

  const handleSave = (setAsDefault: boolean) => {
    if (!editing) return;
    const trimmedName = editing.name.trim();
    if (!trimmedName) {
      notify.error("Name required", "Give this map style a name before saving.");
      return;
    }
    const taken = new Set(styles.map((s) => s.id));
    const id = isNew ? slugifyStyleId(trimmedName, taken) : editing.id;
    saveStyle.mutate({
      realm,
      style: { ...editing, id, name: trimmedName },
      setAsDefault,
    });
  };

  if (editing) {
    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <p className="text-subheadline text-label font-medium">
            {isNew ? "New map style" : `Edit ${editing.name}`}
          </p>
          <Button
            variant="ghost"
            size="xs"
            onClick={() => {
              setEditing(null);
              setIsNew(false);
            }}
          >
            Cancel
          </Button>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="space-y-1">
            <span className="text-caption-1 text-label-secondary block">Style name</span>
            <Input
              value={editing.name}
              onChange={(e) => setEditing({ ...editing, name: e.target.value })}
              placeholder="e.g. Imperial Atlas"
            />
          </label>
          <label className="space-y-1">
            <span className="text-caption-1 text-label-secondary block">Preset family</span>
            <ValueSelect
              value={editing.preset}
              onValueChange={(v) => setEditing({ ...editing, preset: v as MapStylePreset })}
              options={MAP_STYLE_PRESETS.map((p) => [p, PRESET_LABELS[p]] as const)}
            />
          </label>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="space-y-1">
            <span className="text-caption-1 text-label-secondary block">Label font</span>
            <ValueSelect
              value={editing.labelFont}
              onValueChange={(v) => setEditing({ ...editing, labelFont: v as MapStyleFont })}
              options={MAP_STYLE_FONTS.map((f) => [f, FONT_LABELS[f]] as const)}
            />
          </label>
          <div className="flex items-center justify-between pt-5">
            <span className="text-footnote text-label">Show graticule grid</span>
            <Switch
              checked={editing.showGrid}
              onCheckedChange={(checked) => setEditing({ ...editing, showGrid: checked })}
              aria-label="Show graticule grid"
            />
          </div>
        </div>

        <div className="space-y-2">
          <span className="text-caption-1 text-label-secondary block">Palette colours</span>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {(
              [
                ["ocean", "Ocean"],
                ["land", "Land"],
                ["border", "Borders"],
                ["labelColor", "Labels"],
                ["highlightColor", "Highlight"],
                ["defaultNationFill", "Nation fill"],
              ] as const
            ).map(([field, label]) => (
              <label
                key={field}
                className="border-separator bg-surface-secondary flex items-center justify-between rounded-md border px-2.5 py-1.5"
              >
                <span className="text-caption-1 text-label">{label}</span>
                <input
                  type="color"
                  aria-label={`${label} colour`}
                  value={editing.palette[field]}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      palette: { ...editing.palette, [field]: e.target.value },
                    })
                  }
                  className="size-6 cursor-pointer rounded border-0 bg-transparent p-0"
                />
              </label>
            ))}
          </div>
        </div>

        <div className="space-y-2">
          <span className="text-caption-1 text-label-secondary block">Visible layers</span>
          <div className="flex flex-wrap gap-1.5">
            {LAYER_OPTIONS.map(([key, label]) => {
              const active = editing.layers.includes(key);
              return (
                <Button
                  key={key}
                  type="button"
                  size="xs"
                  variant={active ? "default" : "secondary"}
                  aria-pressed={active}
                  onClick={() => toggleLayer(key)}
                >
                  {label}
                </Button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap justify-end gap-2 pt-2">
          <Button
            variant="secondary"
            size="sm"
            disabled={saveStyle.isPending}
            onClick={() => handleSave(false)}
          >
            Save style
          </Button>
          <Button
            variant="default"
            size="sm"
            disabled={saveStyle.isPending}
            onClick={() => handleSave(true)}
          >
            Save &amp; set as default
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-caption-1 text-label-secondary">
          Admins pick one style as the realm&apos;s default view on /maps. Viewers can still switch
          layers freely.
        </p>
        {canEdit && (
          <Button size="xs" variant="secondary" onClick={startCreate}>
            <Plus className="size-3.5" aria-hidden />
            New style
          </Button>
        )}
      </div>

      <FacetList>
        {styles.map((style) => {
          const isDefault = style.id === defaultStyleId;
          const isBuiltIn = BUILTIN_IDS.has(style.id);
          return (
            <FacetRow
              key={style.id}
              title={
                <span className="inline-flex items-center gap-2">
                  <span className="inline-flex items-center gap-0.5" aria-hidden>
                    <span
                      className="border-separator size-3 rounded-full border"
                      style={{ backgroundColor: style.palette.ocean }}
                    />
                    <span
                      className="border-separator size-3 rounded-full border"
                      style={{ backgroundColor: style.palette.land }}
                    />
                    <span
                      className="border-separator size-3 rounded-full border"
                      style={{ backgroundColor: style.palette.highlightColor }}
                    />
                  </span>
                  <span>{style.name}</span>
                  {isDefault && <Badge variant="secondary">Default</Badge>}
                </span>
              }
              subtitle={`${FONT_LABELS[style.labelFont]} · ${style.layers.length} layers`}
              trailing={
                canEdit ? (
                  <div className="flex items-center gap-1">
                    {!isDefault && (
                      <Button
                        size="xs"
                        variant="ghost"
                        disabled={setDefault.isPending}
                        onClick={() => setDefault.mutate({ realm, styleId: style.id })}
                      >
                        <Check className="size-3.5" aria-hidden />
                        Default
                      </Button>
                    )}
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={`Edit ${style.name}`}
                      onClick={() => startEdit(style)}
                    >
                      <EditPencil className="size-3.5" aria-hidden />
                    </Button>
                    {!isBuiltIn ? (
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={`Delete ${style.name}`}
                        disabled={deleteStyle.isPending}
                        onClick={() => deleteStyle.mutate({ realm, styleId: style.id })}
                      >
                        <Trash className="size-3.5" aria-hidden />
                      </Button>
                    ) : savedSet.has(style.id) ? (
                      <Button
                        size="xs"
                        variant="ghost"
                        aria-label={`Reset ${style.name} to defaults`}
                        disabled={deleteStyle.isPending}
                        onClick={() => deleteStyle.mutate({ realm, styleId: style.id })}
                      >
                        <Refresh className="size-3.5" aria-hidden />
                        Reset
                      </Button>
                    ) : null}
                  </div>
                ) : undefined
              }
            />
          );
        })}
      </FacetList>
    </div>
  );
}
