"use client";

// Facet Tabs × Apple Design × Emil Kowalski Design Engineering UX for Pattern Depth
// Features: a SegmentedControl of depth levels with chromatic thought-level dots
// LLM Thought Levels Chromatic System:
//   Level 1: Cyan (#06b6d4) — Fluid / High Variation
//   Level 2: Azure (#0091ff) — Organic / Balanced (Recommended)
//   Level 3: Violet (#8b5cf6) — Faithful / Strong Resonance
//   Level 4: Amber (#f59e0b) — Strict / Corpus Lock
// Philosophy: "Expose the linguistic concept. Hide the implementation."

import React, { useState, useMemo } from "react";
import { motion, AnimatePresence } from "motion/react";
import { HelpCircle, Xmark as X } from "iconoir-react";
import { cn } from "~/lib/utils";
import { Button } from "~/components/ui/button";
import { Toggle } from "~/components/ui/toggle";
import { SegmentedControl } from "~/components/ui/segmented-control";

interface PatternDepthLevel {
  depth: number;
  editorialTier: string;
  dotClassName: string;
}

const PATTERN_DEPTH_LEVELS: PatternDepthLevel[] = [
  {
    depth: 1,
    editorialTier: "Fluid",
    dotClassName: "bg-teal",
  },
  {
    depth: 2,
    editorialTier: "Organic",
    dotClassName: "bg-tint",
  },
  {
    depth: 3,
    editorialTier: "Faithful",
    dotClassName: "bg-indigo",
  },
  {
    depth: 4,
    editorialTier: "Strict",
    dotClassName: "bg-yellow",
  },
];

interface PatternDepthControlProps {
  value: number;
  onChange: (depth: number) => void;
  className?: string;
}

export function PatternDepthControl({ value, onChange, className }: PatternDepthControlProps) {
  const [showHelp, setShowHelp] = useState(false);

  // Memoize segment items with chromatic thought level themes
  const depthOptions = useMemo(() => {
    return PATTERN_DEPTH_LEVELS.map((level) => {
      const isSelected = level.depth === value;
      return {
        value: String(level.depth),
        label: (
          <span className="flex items-center justify-center gap-2 leading-none">
            <span
              className={cn(
                "h-1.5 w-1.5 rounded-full transition-colors duration-200",
                isSelected ? level.dotClassName : "bg-label-secondary"
              )}
            />
            <span className="text-footnote font-mono font-medium">{level.depth}</span>
            <span className="text-caption leading-none font-medium">{level.editorialTier}</span>
          </span>
        ),
      };
    });
  }, [value]);

  return (
    <div className={cn("space-y-2", className)}>
      <div className="flex items-center gap-2 pb-0.5">
        <label className="text-footnote text-label font-medium">Pattern depth</label>

        {/* Help / Info Trigger Icon */}
        <Toggle
          size="sm"
          pressed={showHelp}
          onPressedChange={setShowHelp}
          className="text-label-tertiary min-w-0 rounded-full px-1"
          title="What is Pattern Depth?"
          aria-label="What is Pattern Depth?"
        >
          <HelpCircle className="h-3 w-3" />
        </Toggle>
      </div>

      <SegmentedControl
        options={depthOptions}
        value={String(value)}
        onValueChange={(id) => onChange(parseInt(id, 10))}
        size="sm"
        className="w-full"
        asTabs
      />

      {/* Expandable Help / Info Card */}
      <AnimatePresence>
        {showHelp && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }}
            className="overflow-hidden"
          >
            <div className="border-separator bg-fill-3 text-label-secondary rounded-row text-caption space-y-2 border p-3">
              <div className="text-label flex items-center justify-between font-medium">
                <span className="text-label">About pattern depth</span>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => setShowHelp(false)}
                  aria-label="Close help"
                  className="text-label-secondary hover:text-label"
                >
                  <X className="h-3 w-3" />
                </Button>
              </div>
              <p className="leading-relaxed font-normal">
                Controls the depth of preceding linguistic context used to model and generate forms.
                Higher depth creates tighter fidelity to the seed language, while lower depth
                introduces abstract phonetic variation.
              </p>
              <div className="border-separator text-caption grid grid-cols-2 gap-2 border-t pt-2">
                <div className="flex items-center gap-2">
                  <span className="bg-teal h-1.5 w-1.5 rounded-full" />
                  <span className="text-teal font-medium">1 Fluid:</span>
                  <span>High variation</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="bg-tint h-1.5 w-1.5 rounded-full" />
                  <span className="text-tint font-medium">2 Organic:</span>
                  <span>Natural flow (Recommended)</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="bg-indigo h-1.5 w-1.5 rounded-full" />
                  <span className="text-indigo font-medium">3 Faithful:</span>
                  <span>Strong resonance</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="bg-yellow h-1.5 w-1.5 rounded-full" />
                  <span className="text-yellow font-medium">4 Strict:</span>
                  <span>Corpus lock</span>
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
