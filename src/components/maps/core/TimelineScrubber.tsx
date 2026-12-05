"use client";

/**
 * Read-only historical timeline: dragging to a past moment makes the host swap the political
 * layer for that snapshot ("Return to present" restores it). Hidden when no BorderHistory exists.
 * The slider runs on BorderHistory's real-time stamps; its dates read on the viewed realm's clock,
 * in its calendar.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { Clock, Xmark } from "iconoir-react";
import { CLOCK_PENDING, clockTimeAt } from "~/lib/realms/nation-time";
import { formatRealmDate, type RealmClockReader } from "~/lib/realms/realm-clock";
import { useHistoryRange, useTimelineClock } from "./hooks/useTimelineClock";
import { Slider } from "~/components/ui/slider";
import { Button } from "~/components/ui/button";
import { FacetMaterial } from "~/components/ui/facet";

export interface TimelineScrubberProps {
  /** Current scrubber value (epoch ms). `null` = at "now", show live data. */
  value: number | null;
  /** Notify host of new scrub position. `null` means "now". */
  onChange: (value: number | null) => void;
  /** Realm slug the map shows (`?realm=`); undefined = the viewer's realm. The range is that realm's history. */
  realm?: string;
  /** Optional: hide entirely (e.g. when no history exists). */
  hidden?: boolean;
  /** Extra positioning classes from the host (e.g. shift clear of an open side panel). */
  className?: string;
}

const SCRUB_DEBOUNCE_MS = 200;

/** A real moment as the date it was on the realm's clock, in its calendar ("–" while the clock loads). */
export function timelineDate(realMs: number, clock: RealmClockReader | null): string {
  return clock ? formatRealmDate(clockTimeAt(clock, realMs), clock.calendar) : CLOCK_PENDING;
}

export function TimelineScrubber({
  value,
  onChange,
  realm,
  hidden,
  className,
}: TimelineScrubberProps) {
  // Collapsed to a small pill by default so the card doesn't sit over the map; it stays open
  // while a past date is selected.
  const [expanded, setExpanded] = useState(false);
  const { data: range, isLoading: rangeLoading } = useHistoryRange(realm);
  const clock = useTimelineClock(realm);

  const hasHistory = !!range && range.minTime !== null;
  const effectivelyHidden = hidden || rangeLoading || !hasHistory;

  const minTime = (range?.minTime as number | undefined) ?? 0;
  const maxTime = range?.maxTime ?? 0;

  // Local slider state. Commits to parent (debounced) when paused.
  const isAtNow = value === null;
  const currentValue = isAtNow ? maxTime : (value as number);

  const [draft, setDraft] = useState<number>(currentValue);
  // Keep draft in sync if the parent value changes externally (e.g. "Return to present"),
  // during render.
  const [syncedValue, setSyncedValue] = useState(currentValue);
  if (currentValue !== syncedValue) {
    setSyncedValue(currentValue);
    setDraft(currentValue);
  }

  // Commit `draft` to the parent ~200ms after the user stops dragging.
  const commitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (effectivelyHidden) return;
    if (draft === currentValue) return;
    if (commitTimer.current) clearTimeout(commitTimer.current);
    commitTimer.current = setTimeout(() => {
      // If the user lands on the very end of the range, treat as "now".
      if (Math.abs(draft - maxTime) < 1) {
        onChange(null);
      } else {
        onChange(draft);
      }
    }, SCRUB_DEBOUNCE_MS);
    return () => {
      if (commitTimer.current) clearTimeout(commitTimer.current);
    };
  }, [draft, currentValue, maxTime, onChange, effectivelyHidden]);

  const isSinglePoint = Math.abs(maxTime - minTime) < 1;
  const isDraftAtNow = isAtNow && Math.abs(draft - maxTime) < 1;
  const label = useMemo(() => {
    if (isDraftAtNow) return "Viewing: now";
    const shownMs = draft !== currentValue ? draft : (value ?? draft);
    return `Viewing: ${timelineDate(shownMs, clock)}`;
  }, [isDraftAtNow, draft, currentValue, value, clock]);

  if (effectivelyHidden) return null;

  const stopMapEvents = {
    onMouseDown: (e: React.MouseEvent) => e.stopPropagation(),
    onPointerDown: (e: React.PointerEvent) => e.stopPropagation(),
    onTouchStart: (e: React.TouchEvent) => e.stopPropagation(),
  };

  if (!expanded && isAtNow) {
    return (
      <div {...stopMapEvents} className={`absolute right-4 bottom-12 z-20 ${className ?? ""}`}>
        <FacetMaterial layer="chrome" className="rounded-full">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setExpanded(true)}
            aria-expanded={false}
            className="text-label-secondary rounded-full"
          >
            <Clock aria-hidden />
            Timeline
          </Button>
        </FacetMaterial>
      </div>
    );
  }

  return (
    <div
      {...stopMapEvents}
      className={`absolute right-4 bottom-12 z-20 w-80 max-w-[calc(100vw-2rem)] ${className ?? ""}`}
    >
      <FacetMaterial
        layer="chrome"
        role="group"
        aria-label="Historical timeline"
        className="rounded-card p-4"
      >
        <div className="mb-2 flex items-center justify-between gap-2">
          <h3 className="text-label text-subhead font-semibold">Historical timeline</h3>
          <div className="flex items-center gap-1">
            {!isAtNow && (
              <Button type="button" variant="outline" size="xs" onClick={() => onChange(null)}>
                Return to present
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => {
                if (commitTimer.current) {
                  clearTimeout(commitTimer.current);
                  commitTimer.current = null;
                }
                setDraft(maxTime);
                if (!isAtNow) onChange(null);
                setExpanded(false);
              }}
              className="text-label-secondary h-7 w-7 rounded-full"
              aria-label={isAtNow ? "Close timeline" : "Return to present and close timeline"}
            >
              <Xmark aria-hidden />
            </Button>
          </div>
        </div>

        {isSinglePoint ? (
          <div className="bg-fill-3 rounded-control-sm flex items-center justify-between gap-2 px-3 py-2">
            <span className="text-label text-footnote font-medium">
              Single snapshot: {timelineDate(minTime, clock)}
            </span>
            {isAtNow ? (
              <Button type="button" variant="outline" size="xs" onClick={() => onChange(minTime)}>
                View snapshot
              </Button>
            ) : (
              <Button type="button" variant="outline" size="xs" onClick={() => onChange(null)}>
                Now
              </Button>
            )}
          </div>
        ) : (
          <Slider
            min={minTime}
            max={maxTime}
            step={Math.max(1, Math.floor((maxTime - minTime) / 1000))}
            value={[draft]}
            onValueChange={(v) => setDraft(v[0] ?? maxTime)}
            aria-label="Historical timeline scrubber"
          />
        )}

        <div className="text-label-secondary text-footnote mt-2 flex items-center justify-between">
          <span>{timelineDate(minTime, clock)}</span>
          <span className="mx-2 truncate" title={label}>
            {label}
          </span>
          <span>{timelineDate(maxTime, clock)}</span>
        </div>

        <p className="text-label-secondary text-footnote mt-2 leading-snug">
          Shows the political layer as of the selected date. Snapshots reflect editor history;
          countries without edits show their current border at every date.
        </p>
      </FacetMaterial>
    </div>
  );
}
