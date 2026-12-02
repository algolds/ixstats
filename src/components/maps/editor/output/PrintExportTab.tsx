"use client";

import { useEffect, useMemo, useState } from "react";
import { Download } from "iconoir-react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { SegmentedControl } from "~/components/ui/segmented-control";
import { Switch } from "~/components/ui/switch";
import { ValueSelect } from "~/components/ui/value-select";
import { withBasePath } from "~/lib/base-path";
import {
  buildPermanentMapRenderUrl,
  EXPORT_DPIS,
  EXPORT_TEMPLATE_SPECS,
  type ExportDpi,
  type ExportFormat,
  type ExportTemplateId,
} from "~/lib/maps/export-templates";
import type { RealmMapStyle } from "~/lib/maps/realm-map-styles";

interface PrintExportTabProps {
  realmSlug: string;
  realmName: string;
  styles: RealmMapStyle[];
  defaultStyleId: string;
  getCurrentBBox: () => [number, number, number, number] | null;
}

const PRINT_TEMPLATES = [
  { value: "poster", label: "Poster" },
  { value: "wiki-banner", label: "Wiki banner" },
  { value: "atlas-page", label: "Atlas page" },
] as const;

const DPI_OPTIONS = EXPORT_DPIS.map((dpi) => ({ value: String(dpi), label: `${dpi} DPI` }));

const AREA_OPTIONS = [
  { value: "whole", label: "Whole realm" },
  { value: "viewport", label: "Current view" },
] as const;

interface PrintExportForm {
  template: ExportTemplateId;
  styleId: string;
  dpi: ExportDpi;
  areaMode: "whole" | "viewport";
  capturedBBox: [number, number, number, number] | null;
  title: string;
  subtitle: string;
  attribution: string;
  showTitle: boolean;
  showLegend: boolean;
  showScaleBar: boolean;
  showCompass: boolean;
  showInset: boolean;
}

/**
 * Print-quality export builder (Batch 4): chooses a template, saved style, resolution/DPI,
 * area, and cartographic furniture toggles, with a live server SVG preview and PNG/SVG/PDF downloads.
 */
export function PrintExportTab({
  realmSlug,
  realmName,
  styles,
  defaultStyleId,
  getCurrentBBox,
}: PrintExportTabProps) {
  const [form, setForm] = useState<PrintExportForm>(() => {
    const defs = EXPORT_TEMPLATE_SPECS.poster.defaults;
    return {
      template: "poster",
      styleId: defaultStyleId,
      dpi: 150,
      areaMode: "whole",
      capturedBBox: null,
      title: realmName,
      subtitle: "",
      attribution: "IxStates Cartography",
      showTitle: defs.showTitle,
      showLegend: defs.showLegend,
      showScaleBar: defs.showScaleBar,
      showCompass: defs.showCompass,
      showInset: defs.showInset,
    };
  });

  const patchForm = (patch: Partial<PrintExportForm>) =>
    setForm((prev) => ({ ...prev, ...patch }));

  const selectTemplate = (next: "poster" | "wiki-banner" | "atlas-page") => {
    const defs = EXPORT_TEMPLATE_SPECS[next].defaults;
    patchForm({
      template: next,
      showTitle: defs.showTitle,
      showLegend: defs.showLegend,
      showScaleBar: defs.showScaleBar,
      showCompass: defs.showCompass,
      showInset: defs.showInset,
    });
  };

  const selectArea = (next: "whole" | "viewport") => {
    patchForm({
      areaMode: next,
      ...(next === "viewport" ? { capturedBBox: getCurrentBBox() } : {}),
    });
  };

  const bbox = form.areaMode === "viewport" ? form.capturedBBox : null;

  const buildUrl = useMemo(() => {
    return (format: ExportFormat, download: boolean) =>
      withBasePath(
        buildPermanentMapRenderUrl({
          realm: realmSlug,
          style: form.styleId,
          template: form.template,
          format,
          dpi: form.dpi,
          bbox,
          title: form.title.trim() || undefined,
          subtitle: form.subtitle.trim() || undefined,
          attribution: form.attribution.trim(),
          showTitle: form.showTitle,
          showLegend: form.showLegend,
          showScaleBar: form.showScaleBar,
          showCompass: form.showCompass,
          showInset: form.showInset,
          download,
        })
      );
  }, [realmSlug, form, bbox]);

  const rawPreviewUrl = buildUrl("svg", false);
  const [previewUrl, setPreviewUrl] = useState(rawPreviewUrl);

  useEffect(() => {
    const timer = setTimeout(() => setPreviewUrl(rawPreviewUrl), 250);
    return () => clearTimeout(timer);
  }, [rawPreviewUrl]);

  const spec = EXPORT_TEMPLATE_SPECS[form.template];

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <span className="text-caption-1 text-label-secondary block">Template</span>
        <SegmentedControl
          aria-label="Export template"
          size="sm"
          options={PRINT_TEMPLATES}
          value={form.template as "poster" | "wiki-banner" | "atlas-page"}
          onValueChange={selectTemplate}
        />
        <p className="text-caption-2 text-label-tertiary">{spec.description}</p>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="space-y-1">
          <span className="text-caption-1 text-label-secondary block">Map style</span>
          <ValueSelect
            value={form.styleId}
            onValueChange={(styleId) => patchForm({ styleId })}
            options={styles.map((s) => [s.id, s.name] as const)}
          />
        </label>
        <div className="space-y-1">
          <span className="text-caption-1 text-label-secondary block">Area</span>
          <SegmentedControl
            aria-label="Export area"
            size="sm"
            options={AREA_OPTIONS}
            value={form.areaMode}
            onValueChange={selectArea}
          />
        </div>
      </div>

      <div className="space-y-1">
        <span className="text-caption-1 text-label-secondary block">Resolution (PNG / PDF)</span>
        <SegmentedControl
          aria-label="Export DPI"
          size="sm"
          options={DPI_OPTIONS}
          value={String(form.dpi)}
          onValueChange={(v) => patchForm({ dpi: Number(v) as ExportDpi })}
        />
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="space-y-1">
          <span className="text-caption-1 text-label-secondary block">Title</span>
          <Input
            value={form.title}
            onChange={(e) => patchForm({ title: e.target.value })}
            placeholder={realmName}
          />
        </label>
        <label className="space-y-1">
          <span className="text-caption-1 text-label-secondary block">Subtitle</span>
          <Input
            value={form.subtitle}
            onChange={(e) => patchForm({ subtitle: e.target.value })}
            placeholder="Optional subtitle"
          />
        </label>
      </div>

      <label className="block space-y-1">
        <span className="text-caption-1 text-label-secondary block">Attribution</span>
        <Input
          value={form.attribution}
          onChange={(e) => patchForm({ attribution: e.target.value })}
          placeholder="Attribution text (leave empty to hide)"
        />
      </label>

      <div className="border-separator bg-surface-secondary grid grid-cols-2 gap-x-4 gap-y-2 rounded-md border p-3">
        {(
          [
            ["Title block", "showTitle"],
            ["Legend", "showLegend"],
            ["Scale bar", "showScaleBar"],
            ["Compass rose", "showCompass"],
            ["Locator inset", "showInset"],
          ] as const
        ).map(([label, field]) => (
          <label key={label} className="flex items-center justify-between gap-2">
            <span className="text-caption-1 text-label">{label}</span>
            <Switch
              checked={form[field]}
              onCheckedChange={(checked) => patchForm({ [field]: checked })}
              aria-label={label}
            />
          </label>
        ))}
      </div>

      <div className="space-y-1.5">
        <span className="text-caption-1 text-label-secondary block">Server preview</span>
        <div className="border-separator bg-surface-secondary overflow-hidden rounded-md border">
          <img
            src={previewUrl}
            alt={`${realmName} ${spec.label} preview`}
            className="block max-h-56 w-full object-contain"
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button asChild size="sm" variant="secondary">
          <a href={buildUrl("svg", true)} download>
            <Download className="size-3.5" aria-hidden />
            SVG
          </a>
        </Button>
        <Button asChild size="sm" variant="secondary">
          <a href={buildUrl("pdf", true)} download>
            <Download className="size-3.5" aria-hidden />
            PDF
          </a>
        </Button>
        <Button asChild size="sm" variant="default">
          <a href={buildUrl("png", true)} download>
            <Download className="size-3.5" aria-hidden />
            PNG ({form.dpi} DPI)
          </a>
        </Button>
      </div>
    </div>
  );
}
