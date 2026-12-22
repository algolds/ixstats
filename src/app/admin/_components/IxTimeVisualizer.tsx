"use client";
/**
 * IxTime Visualizer - Unified time visualization with IRL comparison tools
 */

import { useEffect, useState } from "react";
import {
  Clock,
  Activity,
  Refresh as RefreshCw,
  Play,
  Pause,
  ArrowSeparate as ArrowRightLeft,
} from "iconoir-react";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
import { Button } from "~/components/ui/button";
import { Badge } from "~/components/ui/badge";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Separator } from "~/components/ui/separator";
import { Switch } from "~/components/ui/switch";
import { IxTime } from "~/lib/ixtime";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "~/components/ui/table";

// Reference milestones for the timeline table
const MILESTONES = [
  { label: "System start", ixDate: "Oct 4, 2020", realDate: "Oct 4, 2020" },
  { label: "In-Game Epoch", ixDate: "Jan 1, 2028", realDate: "Oct 4, 2022" },
  { label: "Speed change", ixDate: "Jan 1, 2040", realDate: "Jul 27, 2025" },
];

/** The dates and rates the card shows for one moment of game time. */
function describeClock(currentIxTime: number) {
  const multiplier = IxTime.getTimeMultiplier();
  return {
    currentGameYear: IxTime.getCurrentGameYear(currentIxTime),
    multiplier,
    isPaused: IxTime.isPaused(),
    formattedTime: IxTime.formatIxTime(currentIxTime, true),
    equivalentRealDate: new Date(IxTime.convertFromIxTime(currentIxTime)).toLocaleDateString(
      "en-US",
      { weekday: "short", year: "numeric", month: "short", day: "numeric" }
    ),
    ixDaysPerRealDay: IxTime.getIxDaysPerRealDay(multiplier),
    predictedIxTime24h: IxTime.formatIxTime(IxTime.predictIxTimeAfterRealHours(24, multiplier)),
  };
}

/** A real date as the IxTime date it falls on, or the other way round. */
function convertDate(input: string, mode: "irl-to-ix" | "ix-to-irl") {
  const time = new Date(input).getTime();
  if (Number.isNaN(time)) return "Invalid date";
  if (mode === "irl-to-ix") return IxTime.formatIxTime(IxTime.convertToIxTime(time));
  return new Date(IxTime.convertFromIxTime(time)).toLocaleDateString("en-US", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

export function IxTimeVisualizer() {
  const [now, setNow] = useState(() => IxTime.getCurrentIxTime());
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [converterMode, setConverterMode] = useState<"irl-to-ix" | "ix-to-irl">("irl-to-ix");
  const [converterInput, setConverterInput] = useState("");
  const timeData = describeClock(now);

  useEffect(() => {
    if (!autoRefresh) return;
    const interval = setInterval(() => setNow(IxTime.getCurrentIxTime()), 1000);
    return () => clearInterval(interval);
  }, [autoRefresh]);

  const converterResult = converterInput && convertDate(converterInput, converterMode);

  const currentYear = timeData.currentGameYear;
  // The fixed milestones, then projections into the future
  const milestones = [
    ...MILESTONES,
    ...[
      { label: "Current", year: currentYear },
      { label: "+1 Year", year: currentYear + 1 },
      { label: "+5 Years", year: currentYear + 5 },
      { label: "Year 2050", year: 2050 },
      { label: "Year 2060", year: 2060 },
    ]
      .filter((f) => f.year > currentYear || f.label === "Current")
      .map((f) => ({
        label: f.label,
        ixDate: `Jan 1, ${f.year}`,
        realDate: new Date(
          IxTime.convertFromIxTime(IxTime.createGameTime(f.year, 1, 1))
        ).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" }),
      })),
  ];

  return (
    <Card className="flex flex-col gap-6 py-6">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <CardTitle className="text-headline flex items-center gap-2">
            <div className="rounded-control border-blue/20 bg-blue/10 text-blue border p-2">
              <Clock className="h-4 w-4" />
            </div>
            IxTime Visualization
          </CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            <div className="border-separator bg-surface rounded-control flex shrink-0 items-center gap-2 border px-3 py-2">
              <Label
                htmlFor="visualizer-advanced-mode"
                className="text-label-secondary text-subhead cursor-pointer select-none"
              >
                Advanced
              </Label>
              <Switch
                id="visualizer-advanced-mode"
                checked={showAdvanced}
                onCheckedChange={setShowAdvanced}
              />
            </div>
            <Button
              variant="outline"
              size="sm"

              onClick={() => setAutoRefresh(!autoRefresh)}
            >
              {autoRefresh ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              {autoRefresh ? "Pause" : "Resume"}
            </Button>
            <Button
              variant="outline"
              size="sm"

              onClick={() => setNow(IxTime.getCurrentIxTime())}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="rounded-control border-blue/10 bg-blue/5 hover:border-blue/20 duration-fast border p-4 transition-[color,background-color,border-color,box-shadow,opacity,scale,translate]">
            <div className="text-caption text-blue mb-1 flex items-center gap-2">
              <Clock className="h-3.5 w-3.5" /> Current IxTime
            </div>
            <div className="text-headline text-blue leading-tight break-all tabular-nums">
              {timeData.formattedTime}
            </div>
            <div className="text-label-secondary text-caption mt-1">
              Game Year {timeData.currentGameYear}
            </div>
          </div>

          {/* Multiplier + Rate */}
          <div className="rounded-control border-green/10 bg-green/5 hover:border-green/20 duration-fast border p-4 transition-[color,background-color,border-color,box-shadow,opacity,scale,translate]">
            <div className="text-caption text-green mb-1 flex items-center gap-2">
              <Activity className="h-3.5 w-3.5" /> Speed & rate
            </div>
            <div className="flex items-center gap-2">
              <span className="text-headline text-green">{timeData.multiplier}x</span>
              {timeData.isPaused && (
                <Badge variant="destructive" className="px-2 py-0">
                  PAUSED
                </Badge>
              )}
            </div>
            <div className="text-label-secondary text-caption mt-1">
              1 real day = {timeData.ixDaysPerRealDay} IxTime days
            </div>
          </div>
        </div>

        <div className="border-separator bg-surface rounded-control text-caption flex flex-wrap items-center gap-x-6 gap-y-2 border px-4 py-2">
          <div className="text-label-secondary">
            <span className="text-label font-semibold">In 24 real hours:</span>{" "}
            <span className="tabular-nums">{timeData.predictedIxTime24h}</span>
          </div>
          <div className="text-label-secondary">
            <span className="text-label font-semibold">IRL equivalent:</span>{" "}
            <span>{timeData.equivalentRealDate}</span>
          </div>
        </div>

        {showAdvanced && (
          <div className="space-y-6 pt-1">
            <Separator className="border-separator my-1" />

            <div className="space-y-4">
              <div className="flex items-center gap-2">
                <ArrowRightLeft className="text-blue h-4 w-4" />
                <span className="text-label-secondary text-caption">
                  IRL / IxTime Date Converter
                </span>
              </div>

              <div className="border-separator bg-surface rounded-control border p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                  <div className="shrink-0 space-y-2">
                    <Label className="text-label-secondary text-subhead">Direction</Label>
                    <div className="flex gap-1">
                      <Button
                        variant={converterMode === "irl-to-ix" ? "default" : "outline"}
                        size="sm"

                        onClick={() => setConverterMode("irl-to-ix")}
                      >
                        IRL → IX
                      </Button>
                      <Button
                        variant={converterMode === "ix-to-irl" ? "default" : "outline"}
                        size="sm"

                        onClick={() => setConverterMode("ix-to-irl")}
                      >
                        IX → IRL
                      </Button>
                    </div>
                  </div>

                  <div className="flex-1 space-y-2">
                    <Label className="text-label-secondary text-subhead">
                      {converterMode === "irl-to-ix" ? "Enter IRL Date" : "Enter IxTime Date"}
                    </Label>
                    <Input
                      type="date"
                      value={converterInput}
                      onChange={(e) => setConverterInput(e.target.value)}
                      placeholder="YYYY-MM-DD"
                      className="rounded-control-sm md:text-footnote h-(--control-height-sm)"
                    />
                  </div>
                </div>

                {converterResult && (
                  <div className="rounded-control-sm border-blue/20 bg-blue/5 mt-3 border px-3 py-2">
                    <span className="text-label-secondary text-caption">
                      {converterMode === "irl-to-ix" ? "IxTime Date:" : "IRL Date:"}
                    </span>
                    <div className="text-headline text-blue tabular-nums">{converterResult}</div>
                  </div>
                )}
              </div>

              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="px-3">Milestone</TableHead>
                    <TableHead className="px-3">IxTime Date</TableHead>
                    <TableHead className="px-3">IRL Date</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {milestones.map((m, i) => (
                    <TableRow
                      key={i}
                      className={`border-separator hover:bg-fill-4 border-b transition-colors last:border-b-0 ${m.label === "Current" ? "bg-blue/5 text-blue font-semibold" : ""}`}
                    >
                      <TableCell className="px-3">
                        {m.label === "Current" && (
                          <span className="bg-blue mr-2 inline-block h-1.5 w-1.5 rounded-full" />
                        )}
                        {m.label}
                      </TableCell>
                      <TableCell className="px-3">{m.ixDate}</TableCell>
                      <TableCell className="px-3">{m.realDate}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>

            <Separator className="border-separator my-1" />

            <div className="space-y-3">
              <div className="text-footnote grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-control-sm border-blue/10 bg-blue/5 hover:border-blue/20 border px-3 py-2 text-center transition-[color,background-color,border-color,box-shadow,opacity,scale,translate]">
                  <div className="text-blue font-semibold">Real world epoch</div>
                  <div className="text-label-secondary mt-0.5 tabular-nums">Oct 4, 2020</div>
                </div>
                <div className="rounded-control-sm border-green/10 bg-green/5 hover:border-green/20 border px-3 py-2 text-center transition-[color,background-color,border-color,box-shadow,opacity,scale,translate]">
                  <div className="text-green font-semibold">4x → 2x Transition</div>
                  <div className="text-label-secondary mt-0.5 tabular-nums">Jul 27, 2025 IRL</div>
                  <div className="text-label-secondary tabular-nums">Jan 1, 2040 IX</div>
                </div>
                <div className="rounded-control-sm border-purple/10 bg-purple/5 hover:border-purple/20 border px-3 py-2 text-center transition-[color,background-color,border-color,box-shadow,opacity,scale,translate]">
                  <div className="text-purple font-semibold">Now</div>
                  <div className="text-label-secondary mt-0.5 font-semibold">
                    Year {timeData.currentGameYear}
                  </div>
                </div>
              </div>

              <div className="border-separator bg-blue/10 relative h-2.5 rounded-full border p-[1px]">
                {/* Pre-pivot progress (blue) - always full since we're past the pivot */}
                <div
                  className="bg-blue absolute top-[1px] left-[1px] h-[8px] rounded-l-full"
                  style={{ width: "calc(50% - 1px)" }}
                />
                {/* Post-pivot progress (green) */}
                {(() => {
                  const pivotReal = new Date("2025-07-27T00:00:00.000Z").getTime();
                  const realNow = Date.now();
                  if (realNow >= pivotReal) {
                    // Show relative progress in post-pivot era (50% = now, ~100% = far future)
                    const realElapsed = realNow - pivotReal;
                    const fiveYearsMs = 5 * 365.25 * 24 * 60 * 60 * 1000;
                    const pct = Math.min(50, (realElapsed / fiveYearsMs) * 50);
                    return (
                      <div
                        className="bg-green absolute top-[1px] left-1/2 h-[8px]"
                        style={{ width: `calc(${pct}% - 1px)`, borderRadius: "0 9999px 9999px 0" }}
                      />
                    );
                  }
                  return null;
                })()}
              </div>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
