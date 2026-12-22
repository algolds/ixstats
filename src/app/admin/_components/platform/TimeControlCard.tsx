"use client";

import { useState, useEffect } from "react";
import {
  Clock,
  Pause,
  Play,
  Undo as RotateCcw,
  SystemRestart as Loader2,
  Calendar,
} from "iconoir-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "~/components/ui/card";
import { Button } from "~/components/ui/button";
import { Badge } from "~/components/ui/badge";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Slider } from "~/components/ui/slider";
import { Separator } from "~/components/ui/separator";
import { useNotify } from "~/hooks/useNotify";
import { IxTime } from "~/lib/ixtime";
import { api } from "~/trpc/react";
import { cn } from "~/lib/utils";
import { Switch } from "~/components/ui/switch";

const SPEED_PRESETS = [
  {
    label: "Pause",
    value: 0,
    color: "border-red/20 bg-red/5 text-red hover:bg-red/10 hover:border-red/30",
    icon: Pause,
  },
  {
    label: "1x Speed",
    value: 1,
    color: "border-separator bg-fill-4 text-label hover:bg-fill-4",
    icon: Play,
  },
  {
    label: "2x Speed",
    value: 2,
    color: "border-blue/20 bg-blue/5 text-blue hover:bg-blue/10 hover:border-blue/30",
    icon: Play,
  },
  {
    label: "4x Speed",
    value: 4,
    color: "border-indigo/20 bg-indigo/5 text-indigo hover:bg-indigo/10 hover:border-indigo/30",
    icon: Play,
  },
  {
    label: "10x Speed",
    value: 10,
    color: "border-purple/20 bg-purple/5 text-purple hover:bg-purple/10 hover:border-purple/30",
    icon: Play,
  },
];

const YEAR_JUMP_TARGETS = [2045, 2050, 2055, 2060, 2070, 2080];

export function TimeControlCard() {
  const notify = useNotify();
  const utils = api.useUtils();
  const { data: status } = api.admin.getSystemStatus.useQuery(undefined, {
    refetchOnWindowFocus: false,
  });
  // The speed being picked; the server's own speed otherwise
  const [pickedSpeed, setPickedSpeed] = useState<number | null>(null);
  const timeMultiplier = pickedSpeed ?? status?.ixTime.multiplier ?? 2;
  const [custom, setCustom] = useState(() => ({
    date: new Date().toISOString().slice(0, 10),
    time: "12:00",
  }));
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [now, setNow] = useState(() => IxTime.getCurrentIxTime());
  const gameYear = IxTime.getCurrentGameYear(now);

  // Poll IxTime every second for live display
  useEffect(() => {
    const interval = setInterval(() => setNow(IxTime.getCurrentIxTime()), 1000);
    return () => clearInterval(interval);
  }, []);

  const setCustomTime = api.admin.setCustomTime.useMutation();
  const syncBot = api.admin.syncBot.useMutation();
  const setTimePending = setCustomTime.isPending || syncBot.isPending;

  const applyTime = async (ixTime: number, multiplier: number, thenSyncBot: boolean) => {
    try {
      const result = await setCustomTime.mutateAsync({ ixTime, multiplier });
      if (thenSyncBot) await syncBot.mutateAsync();
      notify.success("Time updated", result.message);
    } catch (error) {
      notify.error("Time not updated", error instanceof Error ? error.message : undefined);
    }
    await Promise.all([
      utils.admin.getSystemStatus.invalidate(),
      utils.admin.getBotStatus.invalidate(),
    ]);
    setPickedSpeed(null);
  };

  const applySpeed = (speed: number) => {
    setPickedSpeed(speed);
    void applyTime(IxTime.getCurrentIxTime(), speed, true);
  };

  const applyCustomTime = () => {
    const [year = 0, month = 1, day = 1] = custom.date.split("-").map(Number);
    const [hour = 0, minute = 0] = custom.time.split(":").map(Number);
    void applyTime(IxTime.createGameTime(year, month, day, hour, minute), timeMultiplier, false);
  };

  const ixDaysPerRealDay = IxTime.getIxDaysPerRealDay(timeMultiplier);
  const predictedIn24h = IxTime.predictIxTimeAfterRealHours(24, timeMultiplier);

  const handleJumpToYear = (year: number) => {
    const ixTs = IxTime.createGameTime(year, 1, 1);
    const d = new Date(ixTs);
    setCustom({ date: d.toISOString().slice(0, 10), time: "00:00" });
  };

  return (
    <Card className="flex flex-col gap-6 py-6">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between gap-4">
          <div className="space-y-1">
            <CardTitle className="text-headline flex items-center gap-2">
              <div className="rounded-control border-blue/20 bg-blue/10 text-blue border p-2">
                <Clock className="h-4 w-4" />
              </div>
              Time flow controller
            </CardTitle>
            <CardDescription className="text-footnote">
              Manage system simulation speed, time progression multipliers, and jump benchmarks
            </CardDescription>
          </div>
          <div className="border-separator bg-surface rounded-control flex shrink-0 items-center gap-2 border px-3 py-2">
            <Label
              htmlFor="time-advanced-mode"
              className="text-label-secondary text-subhead cursor-pointer select-none"
            >
              Advanced
            </Label>
            <Switch
              id="time-advanced-mode"
              checked={showAdvanced}
              onCheckedChange={setShowAdvanced}
            />
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        <div className="rounded-control border-blue/20 bg-blue/5 space-y-2 border p-4">
          <div className="text-subhead text-blue flex items-center gap-2 font-medium">
            <span className="relative flex h-2 w-2">
              <span className="bg-blue absolute inline-flex h-full w-full animate-ping rounded-full opacity-75"></span>
              <span className="bg-blue relative inline-flex h-2 w-2 rounded-full"></span>
            </span>
            Current simulation time
          </div>
          <div className="text-headline text-blue leading-tight break-words tabular-nums">
            {IxTime.formatIxTime(now, true)}
          </div>
          <div className="text-label-secondary border-blue/10 text-caption grid grid-cols-1 gap-2 border-t pt-2 sm:grid-cols-2">
            <div>
              <span className="text-label font-semibold">1 real day</span> = {ixDaysPerRealDay} IX
              days
            </div>
            <div>
              <span className="text-label font-semibold">In 24h:</span>{" "}
              {new Date(predictedIn24h).toLocaleDateString("en-US", {
                month: "short",
                day: "numeric",
                year: "numeric",
              })}{" "}
              IX
            </div>
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <Label className="text-label text-caption">Speed multiplier</Label>
            <Badge variant="info" className="rounded-full px-3 py-0.5 tabular-nums">
              {timeMultiplier}x
            </Badge>
          </div>
          <Slider
            value={[timeMultiplier]}
            onValueChange={([v]) => v !== undefined && setPickedSpeed(v)}
            onValueCommit={([v]) => v !== undefined && applySpeed(v)}
            disabled={setTimePending}
            aria-label="Speed multiplier"
            min={0}
            max={10}
            step={0.1}
            className="cursor-grab py-1 active:cursor-grabbing"
          />
          <div className="text-label-secondary text-caption flex justify-between">
            <span>Paused</span>
            <span>2x (Default)</span>
            <span>4x</span>
            <span>10x</span>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {SPEED_PRESETS.map((preset) => {
            const Icon = preset.icon;
            const isSelected = timeMultiplier === preset.value;

            return (
              <Button
                key={preset.label}
                variant="outline"
                size="sm"
                onClick={() => applySpeed(preset.value)}
                disabled={setTimePending}
                aria-pressed={isSelected}
                className={cn(
                  "text-caption duration-fast flex h-9 items-center justify-center gap-2 transition-[color,background-color,border-color,box-shadow,opacity,scale,translate]",
                  isSelected ? "bg-tint-fill border-tint/30 text-tint" : preset.color
                )}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span>{preset.label.replace(" Speed", "")}</span>
              </Button>
            );
          })}
          <Button
            variant="outline"
            size="sm"
            onClick={() => void applyTime(Date.now(), 1, true)}
            disabled={setTimePending}
            className="col-span-2 flex items-center justify-center gap-2 sm:col-span-1"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Reset flow</span>
          </Button>
        </div>

        {showAdvanced && (
          <div className="space-y-4 pt-1">
            <Separator className="border-separator my-1" />

            <div className="space-y-2">
              <Label className="text-label text-caption">Jump to simulation era</Label>
              <div className="grid grid-cols-3 gap-2">
                {YEAR_JUMP_TARGETS.map((year) => {
                  const isPast = year <= gameYear;
                  return (
                    <Button
                      key={year}
                      variant="outline"
                      size="sm"
                      disabled={isPast}
                      onClick={() => handleJumpToYear(year)}
                      className="flex items-center justify-center gap-1"
                    >
                      <Calendar className="text-label-secondary h-3.5 w-3.5 shrink-0" />
                      <span>{year}</span>
                      {isPast && (
                        <span className="text-label-secondary text-footnote ml-0.5 font-normal">
                          (past)
                        </span>
                      )}
                    </Button>
                  );
                })}
              </div>
            </div>

            <Separator className="border-separator my-1" />

            <div className="space-y-3">
              <Label className="text-label text-caption">Set custom time point</Label>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label htmlFor="custom-date" className="text-label-secondary text-subhead">
                    Date
                  </Label>
                  <Input
                    id="custom-date"
                    type="date"
                    value={custom.date}
                    onChange={(e) => setCustom({ ...custom, date: e.target.value })}
                    className="rounded-control-sm md:text-footnote h-(--control-height-sm)"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="custom-time" className="text-label-secondary text-subhead">
                    Time
                  </Label>
                  <Input
                    id="custom-time"
                    type="time"
                    value={custom.time}
                    onChange={(e) => setCustom({ ...custom, time: e.target.value })}
                    className="rounded-control-sm md:text-footnote h-(--control-height-sm)"
                  />
                </div>
              </div>
              <Button
                onClick={applyCustomTime}
                disabled={!custom.date || !custom.time || setTimePending}
                className="h-10 w-full"
              >
                {setTimePending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {setTimePending ? "Setting..." : "Apply Custom Time"}
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
