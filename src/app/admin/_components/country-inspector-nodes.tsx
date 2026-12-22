/** The formula map's nodes: what each shows on the chart and in the details panel, and how they connect. */
import type { ComponentType, ReactNode, SVGProps } from "react";
import type { Edge, Node } from "@xyflow/react";
import {
  Globe,
  Calculator,
  StatUp as TrendingUp,
  Calendar,
  Settings,
  Flash as Zap,
  InfoCircle as Info,
  Dollar as DollarSign,
  Group as Users,
} from "iconoir-react";
import { Badge } from "~/components/ui/badge";
import { formatCompact } from "~/lib/format/compact";
import { cn } from "~/lib/utils";
import type { computeSandboxProjection } from "./country-inspector-calc";

type Projection = NonNullable<ReturnType<typeof computeSandboxProjection>>;

/** `tone` colours the value. */
type Figure = [label: ReactNode, value: ReactNode, tone?: string];

interface NodeSpec {
  /** On the chart. */
  title: string;
  mainValue: string;
  subValue: string;
  position: { x: number; y: number };
  inputs?: string[];
  outputs?: string[];
  /** In the details panel. */
  Icon: ComponentType<SVGProps<SVGSVGElement>>;
  iconTone: string;
  heading: string;
  about: string;
  rows?: Figure[];
  total?: Figure;
  /** Figures as tiles instead of rows; `wide` spans both columns. */
  tiles?: { label: string; value: string; note?: string; tone?: string; wide?: boolean }[];
  effects?: Projection["effects"]["active"];
  formula?: string;
  /** What the formula's parts are, one line each. */
  where?: [name: string, formula: string][];
  note?: string;
}

const pct = (value: number, digits = 2) => `${(value * 100).toFixed(digits)}%`;
const signedPct = (value: number, digits = 2) => `${value >= 0 ? "+" : ""}${pct(value, digits)}`;
const outOf100 = (value: number) => `${Math.round(value)} / 100`;
const usd = (value: number) => `$${value.toLocaleString()}`;

function describeNodes(calc: Projection) {
  const { baseline, settings, effects, popGrowth, gdpGrowth, progression, output, secondary } =
    calc;
  const { details } = secondary;
  const globalPct = pct(settings.globalGrowthFactor - 1);
  const dr = gdpGrowth.diminishingReturns;
  return {
    baseline: {
      title: "Baseline State",
      mainValue: `GDP PC: ${usd(baseline.gdppc)}`,
      subValue: `Pop: ${formatCompact(baseline.pop)} | Area: ${baseline.landArea.toLocaleString()} km²`,
      position: { x: 30, y: 150 },
      inputs: [],
      Icon: Globe,
      iconTone: "text-blue",
      heading: "Baseline state",
      about:
        "These are the baseline values retrieved from the roster sheet, which represent the country's starting parameters.",
      tiles: [
        { label: "Baseline population", value: baseline.pop.toLocaleString() },
        { label: "Baseline GDP PC", value: usd(baseline.gdppc) },
        { label: "Baseline Total GDP", value: usd(baseline.gdp), wide: true },
      ],
      formula: "Total GDP = Population × GDP PC",
    },
    settings: {
      title: "Simulation Modifiers",
      mainValue: `Local Multiplier: ${settings.localGrowthFactor.toFixed(2)}x`,
      subValue: `Global Growth: ${settings.globalGrowthFactor.toFixed(4)} (${globalPct})`,
      position: { x: 30, y: 10 },
      inputs: [],
      Icon: Settings,
      iconTone: "text-yellow",
      heading: "Simulation modifiers",
      about:
        "Global parameters stored in system configuration along with custom sandbox multipliers.",
      rows: [
        ["Global growth factor", `${settings.globalGrowthFactor.toFixed(4)} (${globalPct})`],
        ["Local multiplier slider", `${settings.localGrowthFactor.toFixed(2)}x`, "text-yellow"],
        [`Tier modifier (${baseline.tier})`, `${settings.tierModifier.toFixed(2)}x`],
      ],
      formula: "Base rate × Global × Local × Tier",
    },
    storyteller: {
      title: "Storyteller Effects",
      mainValue: `${effects.active.length} Active Effects`,
      subValue: `GDP modifier: ${signedPct(effects.gdpAdjust, 1)}`,
      position: { x: 30, y: 290 },
      inputs: [],
      Icon: Zap,
      iconTone: "text-indigo",
      heading: "Storyteller effects",
      about: "Aggregate of active database storyteller effects and sandboxed mock events.",
      effects: effects.active,
    },
    popGrowth: {
      title: "Effective Pop Growth",
      mainValue: `${pct(popGrowth.finalRate)} Annual`,
      subValue: `Base Rate: ${pct(popGrowth.baseRate)}`,
      position: { x: 320, y: 50 },
      Icon: Users,
      iconTone: "text-teal",
      heading: "Effective population growth",
      about: "Computes the annual growth rate used to project future populations.",
      rows: [
        ["Baseline pop growth rate", pct(popGrowth.baseRate)],
        ["Storyteller adjustments", signedPct(popGrowth.storytellerAdjust), "text-indigo"],
      ],
      total: ["Final pop growth rate", pct(popGrowth.finalRate)],
      formula: "Final Rate = Base Rate + Adjustments",
    },
    gdpGrowth: {
      title: "Raw GDPPC Growth",
      mainValue: `${pct(gdpGrowth.withStorytellerAdjust)} Raw`,
      subValue: `Base Rate: ${pct(gdpGrowth.baseRate)}`,
      position: { x: 320, y: 220 },
      Icon: DollarSign,
      iconTone: "text-purple",
      heading: "Raw GDPPC growth",
      about:
        "Calculates the raw annual GDP per capita growth rate after combining baseline rates, global multipliers, sandbox controls, and storyteller effects (before diminishing returns and caps).",
      rows: [
        ["Baseline growth rate", pct(gdpGrowth.baseRate)],
        [
          `× Global Factor (${settings.globalGrowthFactor.toFixed(4)})`,
          pct(gdpGrowth.withGlobalFactor),
        ],
        [`× Local Multiplier (${settings.localGrowthFactor}x)`, pct(gdpGrowth.withLocalFactor)],
        [`× Tier Modifier (${settings.tierModifier}x)`, pct(gdpGrowth.withTierModifier)],
        ["+ Storyteller Adjustments", pct(effects.gdpAdjust), "text-indigo"],
        ["× Storyteller Multipliers", signedPct(effects.gdpMultiplier), "text-indigo"],
      ],
      total: ["Raw growth rate", pct(gdpGrowth.withStorytellerAdjust)],
      formula: "Raw Growth = (Base × Global × Local × Tier + Adjustments) × Multipliers",
    },
    diminishingReturns: {
      title: "Diminishing Returns",
      mainValue: `${pct(gdpGrowth.beforeCap)} Reduced`,
      subValue: dr.active ? "Active (exceeds $60k)" : "Inactive (normal)",
      position: { x: 610, y: 220 },
      Icon: Info,
      iconTone: "text-yellow",
      heading: "Diminishing returns calculator",
      about:
        "Applies diminishing returns to wealthier economies (exceeding threshold) using logarithmic decay. This slows down growth rates for extravagant nations.",
      rows: [
        ["Current GDP Per Capita", usd(Math.round(baseline.gdppc))],
        ["Diminishing threshold", "$60,000"],
        [
          "Status",
          <Badge key="status" variant={dr.active ? "warning" : "success"}>
            {dr.active ? "Active" : "Inactive"}
          </Badge>,
        ],
        ["Incoming raw growth", pct(dr.originalRate)],
      ],
      total: ["Reduced rate", pct(dr.reducedRate)],
      formula: "Reduced = Raw / (1 + DiminishingFactor × 0.5)",
      where: [["Factor", "DiminishingFactor = log2(GDPC / 60,000 + 1)"]],
    },
    tierCap: {
      title: "Tier Cap Check",
      mainValue: `Cap: ${pct(gdpGrowth.tierMax)}`,
      subValue: gdpGrowth.isCapped ? "Capped: limit reached" : "Uncapped",
      position: { x: 900, y: 220 },
      Icon: TrendingUp,
      iconTone: "text-pink",
      heading: "Economic tier growth cap",
      about:
        "Limits the maximum annual growth rate based on the country's current economic tier to prevent hyper-growth at high wealth.",
      rows: [
        ["Current tier", baseline.tier],
        ["Max tier growth cap", pct(gdpGrowth.tierMax), "text-pink"],
        [
          "Cap status",
          <Badge key="cap" variant={gdpGrowth.isCapped ? "destructive" : "success"}>
            {gdpGrowth.isCapped ? "Capped" : "Uncapped"}
          </Badge>,
        ],
      ],
      note: `${baseline.tier} limits annual GDPPC growth to ${pct(gdpGrowth.tierMax)}.`,
    },
    progression: {
      title: "Compound Progression",
      mainValue: `${progression.years.toFixed(1)} Years Elapsed`,
      subValue: "Compounds growth over selected years",
      position: { x: 900, y: 50 },
      inputs: ["left", "bottom"],
      Icon: Calendar,
      iconTone: "text-orange",
      heading: "Time progression engine",
      about:
        "Compounds growth rates over the target timeline. Also applies one-time special modifiers (like natural disaster reductions).",
      rows: [
        ["Years projected", progression.years.toFixed(1), "text-orange"],
        ["Compound pop growth factor", `${progression.popGrowthCompound.toFixed(4)}x`],
        ["Compound GDP Growth Factor", `${progression.gdpGrowthCompound.toFixed(4)}x`],
      ],
      formula: "Value_t = Value_0 × (1 + r)^N",
    },
    directModifiers: {
      title: "Direct Modifiers",
      mainValue: `Direct Pop: ${signedPct(progression.directPopModifier, 1)}`,
      subValue: `Direct GDP: ${signedPct(progression.directGdpModifier, 1)}`,
      position: { x: 1190, y: 130 },
      Icon: Zap,
      iconTone: "text-red",
      heading: "Direct special modifiers",
      about:
        "Applies one-time direct modifiers to outputs at the end of simulation (e.g. natural disasters, trade agreements). These are not compounded annually.",
      rows: [
        ["Direct population modifier", signedPct(progression.directPopModifier, 1), "text-red"],
        ["Direct GDP Modifier", signedPct(progression.directGdpModifier, 1), "text-red"],
      ],
      formula: "Output = CompoundedState × (1 + DirectModifier)",
    },
    output: {
      title: "Projected Output",
      mainValue: `GDP: $${formatCompact(output.gdp)}`,
      subValue: `GDPPC: ${usd(Math.round(output.gdppc))} (${output.tier})`,
      position: { x: 1480, y: 130 },
      Icon: TrendingUp,
      iconTone: "text-green",
      heading: "Projected output",
      about: "The final calculated state of the country after running all simulation adjustments.",
      tiles: [
        {
          label: "Projected population",
          value: Math.round(output.pop).toLocaleString(),
          note: `(Tier ${output.popTier})`,
        },
        {
          label: "Projected GDP PC",
          value: usd(Math.round(output.gdppc)),
          note: `(${output.tier})`,
        },
        {
          label: "Projected Total GDP",
          value: `$${formatCompact(output.gdp)}`,
          tone: "text-green",
          wide: true,
        },
        ...(output.popDensity === undefined
          ? []
          : [
              {
                label: "Population density",
                value: `${output.popDensity.toFixed(1)} / km²`,
                wide: true,
              },
            ]),
      ],
      formula: "Total GDP = Population × GDP PC",
    },
    vitality: {
      title: "Economic Vitality",
      mainValue: outOf100(secondary.vitality),
      subValue: `GDP Score: ${details.gdpScore.toFixed(1)} | Bonus: ${details.growthBonus.toFixed(1)}`,
      position: { x: 1770, y: 10 },
      outputs: [],
      Icon: Calculator,
      iconTone: "text-green",
      heading: "Economic vitality formula",
      about: "Calculates index reflecting GDP wealth and growth rate.",
      rows: [
        ["GDP Score Component", `${details.gdpScore.toFixed(1)} / 100`],
        ["Growth bonus", details.growthBonus.toFixed(1)],
      ],
      total: ["Final economic vitality", outOf100(secondary.vitality)],
      formula: "Vitality = (GDP Score × 0.7) + Growth Bonus + 30",
      where: [
        ["GDP Score", "Min(100, (GDPPC / 50,000) × 100)"],
        ["Growth Bonus", "Clamp(Growth Rate × 400, -20, 20)"],
      ],
    },
    wellbeing: {
      title: "Population Wellbeing",
      mainValue: outOf100(secondary.wellbeing),
      subValue: `Growth Health: ${details.growthHealth} | Density Factor: ${details.densityFactor.toFixed(1)}`,
      position: { x: 1770, y: 110 },
      outputs: [],
      Icon: Users,
      iconTone: "text-teal",
      heading: "Population wellbeing formula",
      about: "Combines growth health status and population density factors.",
      rows: [
        ["Growth health", details.growthHealth],
        ["Density factor", details.densityFactor.toFixed(1)],
      ],
      total: ["Final wellbeing", outOf100(secondary.wellbeing)],
      formula: "Wellbeing = (Growth Health + Density Factor) / 2",
      where: [
        ["Growth Health", "Pop Growth > 0 ? 70 : 40"],
        ["Density Factor", "Max(50, 100 - Density / 500)"],
      ],
    },
    efficiency: {
      title: "Gov Efficiency",
      mainValue: outOf100(secondary.efficiency),
      subValue: `Based on Tier: ${output.tier}`,
      position: { x: 1770, y: 210 },
      outputs: [],
      Icon: Settings,
      iconTone: "text-pink",
      heading: "Governmental efficiency formula",
      about: "Computed based on the economic tier category score multiplier.",
      rows: [
        ["Economic tier", output.tier],
        ["Tier base score", Math.round(secondary.efficiency / 0.8)],
      ],
      total: ["Final efficiency", outOf100(secondary.efficiency)],
      formula: "Efficiency = Tier Score × 0.8",
      where: [
        [
          "Tier Scores",
          "Extravagant=95, VeryStrong=85, Strong=75, Healthy=65, Developed=50, Developing=35, Impoverished=25",
        ],
      ],
    },
    diplomatic: {
      title: "Diplomatic Standing",
      mainValue: outOf100(secondary.diplomatic),
      subValue: `Inf: ${details.influence} | Trade: ${details.tradeStrength} | Alliance: ${details.allianceStrength}`,
      position: { x: 1770, y: 310 },
      outputs: [],
      Icon: Globe,
      iconTone: "text-indigo",
      heading: "Diplomatic standing formula",
      about: "Derived from influence, alliances, and trade strength offsets against tensions.",
      rows: [
        ["Global influence", details.influence],
        ["Trade relationship strength", `+${details.tradeStrength}`],
        ["Alliance strength", `+${details.allianceStrength}`],
        ["Diplomatic tensions", `-${details.tensions}`, "text-red"],
      ],
      total: ["Final diplomatic standing", outOf100(secondary.diplomatic)],
      formula: "Standing = Clamp(Influence + Trade + Alliance - Tensions, 40, 100)",
    },
  } satisfies Record<string, NodeSpec>;
}

type FormulaNodeId = keyof ReturnType<typeof describeNodes>;

const EDGES: [
  source: FormulaNodeId,
  target: FormulaNodeId,
  color: string,
  strokeWidth?: number,
  targetHandle?: string,
][] = [
  ["settings", "gdpGrowth", "chart-2"],
  ["baseline", "gdpGrowth", "chart-6"],
  ["baseline", "popGrowth", "chart-6"],
  ["storyteller", "gdpGrowth", "indigo"],
  ["storyteller", "popGrowth", "indigo"],
  ["popGrowth", "progression", "chart-6"],
  ["gdpGrowth", "diminishingReturns", "chart-4"],
  ["diminishingReturns", "tierCap", "chart-7"],
  ["tierCap", "progression", "chart-5", 1.5, "bottom"],
  ["progression", "directModifiers", "chart-2", 2],
  ["directModifiers", "output", "chart-8", 2],
  ["output", "vitality", "chart-3"],
  ["output", "wellbeing", "chart-6"],
  ["output", "efficiency", "chart-4"],
  ["output", "diplomatic", "indigo"],
];

/** The chart for one projection. */
export function buildFormulaFlow(calc: Projection): { nodes: Node[]; edges: Edge[] } {
  const specs: Record<string, NodeSpec> = describeNodes(calc);
  return {
    nodes: Object.entries(specs).map(
      ([id, { title, mainValue, subValue, position, inputs = ["left"], outputs = ["right"] }]) => ({
        id,
        type: "calcNode",
        data: { category: id, title, mainValue, subValue, inputs, outputs },
        position,
      })
    ),
    edges: EDGES.map(([source, target, color, strokeWidth = 1.5, targetHandle = "left"]) => ({
      id: `e-${source}-${target}`,
      source,
      target,
      sourceHandle: "right",
      targetHandle,
      animated: true,
      style: { stroke: `var(--color-${color})`, strokeWidth },
    })),
  };
}

function EffectList({ effects }: { effects: Projection["effects"]["active"] }) {
  if (effects.length === 0) {
    return (
      <p className="text-label-secondary text-footnote italic">No active storyteller modifiers.</p>
    );
  }
  return (
    <div className="text-footnote max-h-[160px] space-y-2 overflow-y-auto pr-1">
      {effects.map((eff, index) => (
        <div
          key={index}
          className={cn(
            "border-separator rounded-control-sm flex items-center justify-between border p-2",
            eff.mock ? "border-indigo/20 bg-indigo/5" : "bg-fill-4"
          )}
        >
          <div>
            <div className="max-w-[150px] truncate font-medium">{eff.name}</div>
            <div className="text-label-secondary text-footnote">
              {eff.type.replace("_", " ")} {eff.mock ? "(Sandbox)" : "(DB)"}
            </div>
          </div>
          <Badge variant="outline" className="tabular-nums">
            {signedPct(eff.value, 1)}
          </Badge>
        </div>
      ))}
    </div>
  );
}

/** The details panel for the picked node. */
export function FormulaNodeDetails({ calc, nodeId }: { calc: Projection; nodeId: string }) {
  const specs: Partial<Record<string, NodeSpec>> = describeNodes(calc);
  const spec = specs[nodeId];
  if (!spec) return null;
  const { Icon, iconTone, heading, about, rows, total, tiles, effects, formula, where, note } =
    spec;
  return (
    <div className="space-y-4">
      <h4 className="text-label text-headline flex items-center gap-2">
        <Icon className={cn("h-4 w-4", iconTone)} />
        {heading}
      </h4>
      <p className="text-label-secondary text-footnote leading-relaxed">{about}</p>
      {effects && <EffectList effects={effects} />}
      {tiles && (
        <div className="text-footnote grid grid-cols-2 gap-2">
          {tiles.map((tile) => (
            <div
              key={tile.label}
              className={cn(
                "border-separator bg-fill-4 rounded-control p-3",
                tile.wide && "col-span-2"
              )}
            >
              <span className="text-label-secondary block">{tile.label}</span>
              <span className={cn("font-semibold tabular-nums", tile.tone ?? "text-label")}>
                {tile.value}
              </span>
              {tile.note && <span className="text-label-secondary block">{tile.note}</span>}
            </div>
          ))}
        </div>
      )}
      {rows && (
        <div className="text-footnote space-y-2">
          {rows.map(([label, value, tone], index) => (
            <div
              key={index}
              className="border-separator flex items-center justify-between border-b pb-2"
            >
              <span className="text-label-secondary">{label}</span>
              <span className={cn("font-semibold tabular-nums", tone)}>{value}</span>
            </div>
          ))}
          {total && (
            <div className="text-label flex justify-between font-semibold">
              <span>{total[0]}</span>
              <span className="tabular-nums">{total[1]}</span>
            </div>
          )}
        </div>
      )}
      {(formula ?? note) && (
        <div className="text-label-secondary bg-fill-4 rounded-control-sm text-footnote space-y-1 p-2">
          {note && <div>{note}</div>}
          {formula && (
            <div>
              Formula: <code className="font-semibold tabular-nums">{formula}</code>
            </div>
          )}
          {where?.map(([name, partFormula]) => (
            <div key={name}>
              {name}: <code className="font-semibold tabular-nums">{partFormula}</code>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
