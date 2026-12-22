"use client";

import { useState } from "react";
import {
  Globe,
  Flash as Zap,
  SystemRestart as Loader2,
  NavArrowDown as ChevronDown,
  NavArrowUp as ChevronUp,
  InfoCircle as Info,
} from "iconoir-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "~/components/ui/card";
import { Button } from "~/components/ui/button";
import { Badge } from "~/components/ui/badge";
import { Label } from "~/components/ui/label";
import { Switch } from "~/components/ui/switch";
import { Slider } from "~/components/ui/slider";
import { Separator } from "~/components/ui/separator";
import { Skeleton } from "~/components/ui/skeleton";
import { useNotify } from "~/hooks/useNotify";
import { api, type RouterOutputs } from "~/trpc/react";

type AdminConfig = RouterOutputs["admin"]["getConfig"];
type Tier = keyof AdminConfig["tierGrowthModifiers"];
/** The settings one slider moves. */
type NumberSetting = {
  [K in keyof AdminConfig]: AdminConfig[K] extends number ? K : never;
}[keyof AdminConfig];

const GROWTH_PRESETS = [
  { label: "Recession", value: 0.98, color: "text-red" },
  { label: "Stagnant", value: 1.0, color: "text-label-secondary" },
  { label: "Normal", value: 1.0321, color: "text-green" },
  { label: "Boom", value: 1.08, color: "text-blue" },
];

const TIER_INFO: { tier: Tier; range: string; maxGrowth: string }[] = [
  { tier: "Impoverished", range: "$0-$9,999", maxGrowth: "10%" },
  { tier: "Developing", range: "$10k-$24.9k", maxGrowth: "7.5%" },
  { tier: "Developed", range: "$25k-$34.9k", maxGrowth: "5%" },
  { tier: "Healthy", range: "$35k-$44.9k", maxGrowth: "3.5%" },
  { tier: "Strong", range: "$45k-$54.9k", maxGrowth: "2.75%" },
  { tier: "Very Strong", range: "$55k-$64.9k", maxGrowth: "1.5%" },
  { tier: "Extravagant", range: "$65k+", maxGrowth: "0.5%" },
];

const usd = (value: number) => `$${(value / 1000).toFixed(0)}k`;
const percent = (value: number) => `${(value * 100).toFixed(1)}%`;

interface SettingSliderProps {
  label: string;
  /** The value as the badge shows it. */
  text: string;
  value: number;
  onChange: (value: number) => void;
  min: number;
  max: number;
  step: number;
  /** Labels spread under the track. */
  marks?: string[];
}

function SettingSlider({ label, text, marks = [], value, onChange, ...range }: SettingSliderProps) {
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <Label className="text-label text-caption">{label}</Label>
        <Badge variant="secondary" className="rounded-full px-3 py-0.5 tabular-nums">
          {text}
        </Badge>
      </div>
      <Slider
        aria-label={label}
        value={[value]}
        onValueChange={([v]) => v !== undefined && onChange(v)}
        {...range}
        className="cursor-grab py-1 active:cursor-grabbing"
      />
      {marks.length > 0 && (
        <div className="text-label-secondary text-caption flex justify-between">
          {marks.map((mark) => (
            <span key={mark}>{mark}</span>
          ))}
        </div>
      )}
    </div>
  );
}

const SWITCHES = [
  {
    key: "autoUpdate",
    label: "Auto calculations",
    hint: "Recalculate every nation on a schedule. Force recalculation works either way.",
  },
  {
    key: "botSyncEnabled",
    label: "Discord bot sync",
    hint: "Follow time changes the Discord bot sends. Sync from bot works either way.",
  },
] as const;

/** The engine's economic settings. Nothing changes until Save; the engine reads them at its next calculation. */
export function EconomicControlCard() {
  const notify = useNotify();
  const utils = api.useUtils();
  const { data: saved, error } = api.admin.getConfig.useQuery();
  // Only the settings changed here, so a save can never put a default over a live value
  const [draft, setDraft] = useState<Partial<AdminConfig>>({});
  const [showTierModifiers, setShowTierModifiers] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const saveConfig = api.admin.saveConfig.useMutation({
    onSuccess: async () => {
      await utils.admin.getConfig.invalidate();
      setDraft({});
      notify.success("Economic settings saved", "They apply from the next calculation.");
    },
    onError: (e) => notify.error("Economic settings not saved", e.message),
  });
  const recalculate = api.admin.forceRecalculation.useMutation({
    onSuccess: async () => {
      notify.success("Recalculation finished");
      await Promise.all([
        utils.admin.getSystemStatus.invalidate(),
        utils.admin.getCalculationLogs.invalidate(),
      ]);
    },
    onError: (e) => notify.error("Recalculation failed", e.message),
  });

  if (!saved) {
    return error ? (
      <Card className="text-label-secondary text-footnote p-6">
        Economic settings could not be loaded: {error.message}
      </Card>
    ) : (
      <Skeleton className="rounded-card h-96 w-full" aria-label="Loading economic settings" />
    );
  }

  const config = { ...saved, ...draft };
  const change = (patch: Partial<AdminConfig>) => setDraft((prev) => ({ ...prev, ...patch }));
  const setting = (key: NumberSetting) => ({
    value: config[key],
    onChange: (value: number) => change({ [key]: value }),
  });
  const changeTier = (tier: Tier, value: number) =>
    change({ tierGrowthModifiers: { ...config.tierGrowthModifiers, [tier]: value } });
  const hasChanges = Object.keys(draft).length > 0;
  const growthPercent = ((config.globalGrowthFactor - 1) * 100).toFixed(2);

  return (
    <Card className="flex flex-col gap-6 py-6">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <CardTitle className="text-headline flex items-center gap-2">
              <div className="rounded-control border-indigo/20 bg-indigo/10 text-indigo border p-2">
                <Globe className="h-4 w-4" />
              </div>
              Global economic controls
            </CardTitle>
            <CardDescription className="text-footnote">
              Growth factor, inflation, tier modifiers, and diminishing returns. Saved changes apply
              on the next calculation cycle.
            </CardDescription>
          </div>
          <div className="border-separator bg-surface rounded-control flex shrink-0 items-center gap-2 border px-3 py-2">
            <Label
              htmlFor="econ-advanced-mode"
              className="text-label-secondary text-subhead cursor-pointer select-none"
            >
              Advanced
            </Label>
            <Switch
              id="econ-advanced-mode"
              checked={showAdvanced}
              onCheckedChange={setShowAdvanced}
            />
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="space-y-3">
          <SettingSlider
            label="Global growth factor"
            text={`${config.globalGrowthFactor.toFixed(4)} (${growthPercent}%)`}
            {...setting("globalGrowthFactor")}
            min={0.5}
            max={2.0}
            step={0.001}
            marks={["-50%", "0%", "+3.21%", "+100%"]}
          />
          <div className="flex flex-wrap gap-2">
            {GROWTH_PRESETS.map((preset) => {
              const isActive = Math.abs(config.globalGrowthFactor - preset.value) < 0.001;
              return (
                <Button
                  key={preset.label}
                  variant={isActive ? "default" : "outline"}
                  size="sm"
                  onClick={() => change({ globalGrowthFactor: preset.value })}
                >
                  <span className={isActive ? "" : preset.color}>{preset.label}</span>
                </Button>
              );
            })}
          </div>
        </div>

        <Separator className="border-separator" />

        <SettingSlider
          label="Base inflation rate"
          text={percent(config.baseInflationRate)}
          {...setting("baseInflationRate")}
          min={0}
          max={0.1}
          step={0.001}
          marks={["0%", "2% (default)", "5%", "10%"]}
        />

        {showAdvanced && (
          <div className="space-y-6 pt-1">
            <Separator className="border-separator my-1" />

            <div className="space-y-4">
              <div className="flex items-center gap-2">
                <Label className="text-label-secondary text-subhead">Diminishing returns</Label>
                <Info className="text-label-secondary h-3.5 w-3.5" />
              </div>
              <p className="text-label-secondary text-footnote leading-relaxed">
                Countries above the GDP/capita threshold experience reduced growth rates.
              </p>

              <SettingSlider
                label="Threshold"
                text={usd(config.diminishingReturnsThreshold)}
                {...setting("diminishingReturnsThreshold")}
                min={40000}
                max={100000}
                step={1000}
              />
              <SettingSlider
                label="Factor (strength)"
                text={config.diminishingReturnsFactor.toFixed(2)}
                {...setting("diminishingReturnsFactor")}
                min={0.1}
                max={1.0}
                step={0.01}
                marks={["Weak (0.1)", "Default (0.5)", "Strong (1.0)"]}
              />
            </div>

            <Separator className="border-separator my-1" />

            <SettingSlider
              label="Minimum growth floor"
              text={percent(config.minGrowthFloor)}
              {...setting("minGrowthFloor")}
              min={-0.2}
              max={0}
              step={0.005}
              marks={["-20%", "-10% (default)", "0%"]}
            />

            <Separator className="border-separator my-1" />

            {/* Tier Growth Modifiers (Collapsible) */}
            <div className="space-y-3">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setShowTierModifiers(!showTierModifiers)}
                aria-expanded={showTierModifiers}
                className="group text-label-secondary hover:text-label text-subhead w-full justify-between px-2 text-left"
              >
                Tier growth modifiers
                {showTierModifiers ? (
                  <ChevronUp aria-hidden className="h-4 w-4" />
                ) : (
                  <ChevronDown aria-hidden className="h-4 w-4" />
                )}
              </Button>
              <p className="text-label-secondary text-footnote leading-relaxed">
                Per-tier multipliers applied to base growth rates. 1.0x = no change.
              </p>

              {showTierModifiers && (
                <div className="border-separator bg-surface rounded-control space-y-4 border p-4">
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    {TIER_INFO.map(({ tier, range, maxGrowth }) => {
                      const value = config.tierGrowthModifiers[tier];
                      return (
                        <div
                          key={tier}
                          className="border-separator bg-surface rounded-control border p-3"
                        >
                          <SettingSlider
                            label={tier}
                            text={`${range} | max ${maxGrowth} | ${value.toFixed(2)}x`}
                            value={value}
                            onChange={(v) => changeTier(tier, v)}
                            min={0.5}
                            max={2.0}
                            step={0.01}
                          />
                        </div>
                      );
                    })}
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    className="w-full"
                    onClick={() =>
                      change({
                        tierGrowthModifiers: {
                          Impoverished: 1,
                          Developing: 1,
                          Developed: 1,
                          Healthy: 1,
                          Strong: 1,
                          "Very Strong": 1,
                          Extravagant: 1,
                        },
                      })
                    }
                  >
                    Reset all to 1.0x
                  </Button>
                </div>
              )}
            </div>
          </div>
        )}

        <Separator className="border-separator" />

        <div className="space-y-3">
          <h3 className="text-subhead text-label-secondary">Calculation automation</h3>
          {SWITCHES.map(({ key, label, hint }) => (
            <div
              key={key}
              className="border-separator bg-surface rounded-control flex items-center justify-between border p-3"
            >
              <div className="space-y-0.5">
                <Label htmlFor={key} className="text-label text-caption">
                  {label}
                </Label>
                <p className="text-label-secondary text-footnote">{hint}</p>
              </div>
              <Switch
                id={key}
                checked={config[key]}
                onCheckedChange={(checked) => change({ [key]: checked })}
              />
            </div>
          ))}
        </div>

        <Separator className="border-separator" />

        <div className="grid gap-2 sm:grid-cols-2">
          <Button
            onClick={() => saveConfig.mutate(config)}
            disabled={!hasChanges || saveConfig.isPending}
          >
            {saveConfig.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Save settings
          </Button>
          <Button
            variant="outline"
            onClick={() => recalculate.mutate()}
            disabled={hasChanges || saveConfig.isPending || recalculate.isPending}
          >
            {recalculate.isPending ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <Zap className="mr-2 h-4 w-4 fill-current" />
            )}
            {recalculate.isPending ? "Calculating..." : "Force recalculation"}
          </Button>
        </div>
        {hasChanges && (
          <p className="text-label-secondary text-footnote">
            Unsaved changes. Save them before you recalculate.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
