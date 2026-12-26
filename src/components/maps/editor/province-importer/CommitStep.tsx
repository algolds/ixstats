"use client";

import React, { memo } from "react";
import { WarningTriangle as AlertTriangle, Refresh as Replace } from "iconoir-react";
import type { useProvinceImporter } from "~/hooks/useProvinceImporter";
import { Checkbox } from "~/components/ui/checkbox";

interface CommitStepProps {
  importer: ReturnType<typeof useProvinceImporter>;
}

function SummaryCard({
  rows,
}: {
  rows: Array<{ label: string; value: React.ReactNode; valueClass?: string }>;
}) {
  return (
    <div className="border-separator rounded-control space-y-2 border p-3">
      {rows.map(({ label, value, valueClass = "text-label" }) => (
        <div key={label} className="text-footnote flex justify-between">
          <span className="text-label-secondary">{label}</span>
          <span className={`${valueClass} font-medium`}>{value}</span>
        </div>
      ))}
    </div>
  );
}

const LIST_CLASS = "border-separator rounded-control max-h-[200px] overflow-y-auto border";

export const CommitStep = memo(function CommitStep({ importer }: CommitStepProps) {
  const isCities = importer.importScope === "cities";
  const provinces = importer.currentProvinces.filter((p) => p.included);
  const report = importer.validationReport;

  return (
    <div className="space-y-4">
      <h3 className="text-label text-body font-medium">Import summary</h3>

      {isCities ? (
        <>
          <SummaryCard
            rows={[
              { label: "Cities", value: importer.alignedCities.length },
              {
                label: "Capitals",
                value: importer.alignedCities.filter((c) => c.isCapital).length,
              },
            ]}
          />

          <div className={LIST_CLASS}>
            {importer.alignedCities.map((c, index) => (
              <div
                key={index}
                className="border-separator flex items-center justify-between border-b px-3 py-2 last:border-0"
              >
                <span className="text-label text-footnote">
                  {c.name || `Unnamed city ${index + 1}`}
                </span>
                {c.isCapital && (
                  <span className="bg-tint-fill text-tint text-caption rounded-control-sm px-2 py-0.5 font-semibold">
                    Capital
                  </span>
                )}
              </div>
            ))}
          </div>
        </>
      ) : (
        <>
          <SummaryCard
            rows={[
              { label: "Regions", value: provinces.length },
              ...(report
                ? [
                    { label: "Coverage", value: `${report.coveragePercent}%` },
                    {
                      label: "Gaps",
                      value: report.gaps.length,
                      valueClass: report.gaps.length > 0 ? "text-yellow" : "text-green",
                    },
                    {
                      label: "Overlaps",
                      value: report.overlaps.length,
                      valueClass: report.overlaps.length > 0 ? "text-red" : "text-green",
                    },
                  ]
                : []),
            ]}
          />

          <div className={LIST_CLASS}>
            {provinces.map((p) => (
              <div
                key={p.sourceId}
                className="border-separator flex items-center gap-2 border-b px-3 py-2 last:border-0"
              >
                {p.color && (
                  <div
                    className="border-separator h-3 w-3 rounded-xs border"
                    style={{ backgroundColor: p.color }}
                  />
                )}
                <span className="text-label text-footnote">{p.name}</span>
              </div>
            ))}
          </div>
        </>
      )}

      {!isCities && importer.existingSubdivisions.length > 0 && (
        <div className="rounded-control border-yellow/30 bg-yellow/5 border p-3">
          <label className="flex cursor-pointer items-start gap-2">
            <Checkbox
              checked={importer.replaceExisting}
              onCheckedChange={(c) => importer.setReplaceExisting(c === true)}
            />
            <div>
              <span className="text-caption text-yellow flex items-center gap-1">
                <Replace className="h-3 w-3" />
                Replace existing regions
              </span>
              <p className="text-label-secondary text-footnote mt-0.5">
                Deletes {importer.existingSubdivisions.length}{" "}
                {importer.existingSubdivisions.length === 1 ? "region" : "regions"}. Undo (Ctrl+Z)
                restores them.
              </p>
            </div>
          </label>
        </div>
      )}

      {!isCities && report && !report.valid && (
        <div className="border-separator rounded-control text-footnote text-yellow flex items-start gap-2 border px-3 py-2">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>Some shape problems are not fixed.</span>
        </div>
      )}
    </div>
  );
});
