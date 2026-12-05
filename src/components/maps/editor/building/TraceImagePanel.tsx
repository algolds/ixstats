"use client";

import { useRef, useState } from "react";
import { Eye, EyeClosed, MediaImage, Trash } from "iconoir-react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Slider } from "~/components/ui/slider";
import type { TraceImageState } from "../hooks/useTraceImageOverlay";

interface TraceImagePanelProps {
  trace: TraceImageState | null;
  onChange: (next: TraceImageState | null) => void;
  onFitToView: () => [number, number, number, number] | null;
}

const DEFAULT_BOUNDS: [number, number, number, number] = [-40, -25, 40, 25];

/** Controls for tracing over an uploaded image aligned to globe bounds with opacity control. */
export function TraceImagePanel({ trace, onChange, onFitToView }: TraceImagePanelProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [drafts, setDrafts] = useState<Partial<Record<0 | 1 | 2 | 3, string>>>({});

  const handleFile = (file: File | undefined) => {
    if (!file) return;
    if (trace?.url) URL.revokeObjectURL(trace.url);
    const url = URL.createObjectURL(file);
    const bounds = onFitToView() ?? DEFAULT_BOUNDS;
    setDrafts({});
    onChange({ url, fileName: file.name, bounds, opacity: 0.55, visible: true });
  };

  const setBound = (index: 0 | 1 | 2 | 3, raw: string) => {
    if (!trace) return;
    setDrafts((prev) => ({ ...prev, [index]: raw }));
    const trimmed = raw.trim();
    if (!trimmed || trimmed === "-" || trimmed === "." || trimmed === "-.") return;
    const val = Number(trimmed);
    if (!Number.isFinite(val)) return;
    const next: [number, number, number, number] = [...trace.bounds];
    next[index] = val;
    onChange({ ...trace, bounds: next });
  };

  const clearDraft = (index: 0 | 1 | 2 | 3) => {
    setDrafts((prev) => {
      if (!(index in prev)) return prev;
      const next = { ...prev };
      delete next[index];
      return next;
    });
  };

  const hasInvertedBounds =
    trace !== null && (trace.bounds[0] >= trace.bounds[2] || trace.bounds[1] >= trace.bounds[3]);

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <Button variant="secondary" onClick={() => inputRef.current?.click()}>
          <MediaImage className="size-4" aria-hidden />
          {trace ? "Replace reference image" : "Upload reference image"}
        </Button>
        {trace && (
          <>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={trace.visible ? "Hide trace image" : "Show trace image"}
              onClick={() => onChange({ ...trace, visible: !trace.visible })}
            >
              {trace.visible ? <Eye className="size-4" aria-hidden /> : <EyeClosed className="size-4" aria-hidden />}
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Remove trace image"
              onClick={() => {
                URL.revokeObjectURL(trace.url);
                setDrafts({});
                onChange(null);
              }}
            >
              <Trash className="size-4" aria-hidden />
            </Button>
          </>
        )}
        <input
          ref={inputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/svg+xml"
          className="hidden"
          onChange={(e) => {
            handleFile(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </div>

      {!trace ? (
        <p className="text-footnote text-label-secondary">
          Upload a map scan or Photoshop export, align it to the globe, and adjust its opacity while drawing coastlines or borders over it.
        </p>
      ) : (
        <div className="space-y-4">
          <p className="text-footnote text-label truncate font-medium">{trace.fileName}</p>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label htmlFor="trace-opacity" className="text-footnote text-label-secondary">
                Opacity
              </label>
              <span className="text-caption-1 text-label-secondary">
                {Math.round(trace.opacity * 100)}%
              </span>
            </div>
            <Slider
              id="trace-opacity"
              aria-label="Trace image opacity"
              min={0}
              max={100}
              value={[Math.round(trace.opacity * 100)]}
              onValueChange={([v]) => onChange({ ...trace, opacity: (v ?? 0) / 100 })}
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-footnote text-label-secondary">Globe alignment (degrees)</span>
              <Button
                variant="ghost"
                size="xs"
                onClick={() => {
                  const fitted = onFitToView();
                  if (fitted) {
                    setDrafts({});
                    onChange({ ...trace, bounds: fitted });
                  }
                }}
              >
                Fit to current view
              </Button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  [0, "West lng"],
                  [2, "East lng"],
                  [3, "North lat"],
                  [1, "South lat"],
                ] as const
              ).map(([idx, label]) => (
                <label key={label} className="space-y-1">
                  <span className="text-caption-1 text-label-secondary block">{label}</span>
                  <Input
                    type="text"
                    inputMode="decimal"
                    aria-label={label}
                    value={drafts[idx] ?? String(trace.bounds[idx])}
                    onChange={(e) => setBound(idx, e.target.value)}
                    onBlur={() => clearDraft(idx)}
                  />
                </label>
              ))}
            </div>
            {hasInvertedBounds && (
              <p role="alert" className="text-caption-1 text-destructive">
                Inverted bounds: West must be less than East, and South less than North.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
