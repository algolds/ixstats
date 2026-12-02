"use client";

import { useMemo, useState } from "react";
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
  const [template, setTemplate] = useState<ExportTemplateId>("poster");
  const [styleId, setStyleId] = useState<string>(defaultStyleId);
  const [dpi, setDpi] = useState<ExportDpi>(150);
  const [areaMode, setAreaMode] = useState<"whole" | "viewport">("whole");
  const [capturedBBox, setCapturedBBox] = useState<[number, number, number, number] | null>(null);

  const initialDefaults = EXPORT_TEMPLATE_SPECS.poster.defaults;
  const [title, setTitle] = useState(realmName);
  const [subtitle, setSubtitle] = useState("");
  const [attribution, setAttribution] = useState("IxStates Cartography");
  const [showTitle, setShowTitle] = useState(initialDefaults.showTitle);
  const [showLegend, setShowLegend] = useState(initialDefaults.showLegend);
  const [showScaleBar, setShowScaleBar] = useState(initialDefaults.showScaleBar);
  const [showCompass, setShowCompass] = useState(initialDefaults.showCompass);
  const [showInset, setShowInset] = useState(initialDefaults.showInset);

  const selectTemplate = (next: "poster" | "wiki-banner" | "atlas-page") => {
    setTemplate(next);
    const defs = EXPORT_TEMPLATE_SPECS[next].defaults;
    setShowTitle(defs.showTitle);
    setShowLegend(defs.showLegend);
    setShowScaleBar(defs.showScaleBar);
    setShowCompass(defs.showCompass);
    setShowInset(defs.showInset);
  };

  const selectArea = (next: "whole" | "viewport") => {
    setAreaMode(next);
    if (next === "viewport") setCapturedBBox(getCurrentBBox());
  };

  const bbox = areaMode === "viewport" ? capturedBBox : null;

  const buildUrl = useMemo(() => {
    return (format: ExportFormat, download: boolean) =>
      withBasePath(
        buildPermanentMapRenderUrl({
          realm: realmSlug,
          style: styleId,
          template,
          format,
          dpi,
          bbox,
          title: title.trim() || undefined,
          subtitle: subtitle.trim() || undefined,
          attribution: attribution.trim() || undefined,
          showTitle,
          showLegend,
          showScaleBar,
          showCompass,
          showInset,
          download,
        })
      );
  }, [
    realmSlug,
    styleId,
    template,
    dpi,
    bbox,
    title,
    subtitle,
    attribution,
    showTitle,
    showLegend,
    showScaleBar,
    showCompass,
    showInset,
  ]);

  const previewUrl = buildUrl("svg", false);
  const spec = EXPORT_TEMPLATE_SPECS[template];

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <span className="text-caption-1 text-label-secondary block">Template</span>
        <SegmentedControl
          aria-label="Export template"
          size="sm"
          options={PRINT_TEMPLATES}
          value={template as "poster" | "wiki-banner" | "atlas-page"}
          onValueChange={selectTemplate}
        />
        <p className="text-caption-2 text-label-tertiary">{spec.description}</p>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="space-y-1">
          <span className="text-caption-1 text-label-secondary block">Map style</span>
          <ValueSelect
            value={styleId}
            onValueChange={setStyleId}
            options={styles.map((s) => [s.id, s.name] as const)}
          />
        </label>
        <div className="space-y-1">
          <span className="text-caption-1 text-label-secondary block">Area</span>
          <SegmentedControl
            aria-label="Export area"
            size="sm"
            options={AREA_OPTIONS}
            value={areaMode}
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
          value={String(dpi)}
          onValueChange={(v) => setDpi(Number(v) as ExportDpi)}
        />
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="space-y-1">
          <span className="text-caption-1 text-label-secondary block">Title</span>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={realmName} />
        </label>
        <label className="space-y-1">
          <span className="text-caption-1 text-label-secondary block">Subtitle</span>
          <Input
            value={subtitle}
            onChange={(e) => setSubtitle(e.target.value)}
            placeholder="Optional subtitle"
          />
        </label>
      </div>

      <label className="block space-y-1">
        <span className="text-caption-1 text-label-secondary block">Attribution</span>
        <Input
          value={attribution}
          onChange={(e) => setAttribution(e.target.value)}
          placeholder="Attribution text"
        />
      </label>

      <div className="border-separator bg-surface-secondary grid grid-cols-2 gap-x-4 gap-y-2 rounded-md border p-3">
        {(
          [
            ["Title block", showTitle, setShowTitle],
            ["Legend", showLegend, setShowLegend],
            ["Scale bar", showScaleBar, setShowScaleBar],
            ["Compass rose", showCompass, setShowCompass],
            ["Locator inset", showInset, setShowInset],
          ] as const
        ).map(([label, checked, setter]) => (
          <label key={label} className="flex items-center justify-between gap-2">
            <span className="text-caption-1 text-label">{label}</span>
            <Switch checked={checked} onCheckedChange={setter} aria-label={label} />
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
            PNG ({dpi} DPI)
          </a>
        </Button>
      </div>
    </div>
  );
}
