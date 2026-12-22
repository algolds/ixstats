"use client";

import React, { useState, useMemo, useEffect } from "react";
import dynamic from "next/dynamic";
import { useNodesState, useEdgesState, type Node, type Edge } from "@xyflow/react";

const CountryFormulaFlow = dynamic(() => import("./CountryFormulaFlow"), {
  ssr: false,
  loading: () => (
    <div className="border-separator bg-surface rounded-row flex h-[480px] w-full items-center justify-center border">
      <div className="border-indigo h-6 w-6 animate-spin rounded-full border-2 border-t-transparent" />
    </div>
  ),
});

import { Search, Calculator, Plus, Trash as Trash2, SystemRestart as Loader2 } from "iconoir-react";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Slider } from "~/components/ui/slider";
import { ScrollArea } from "~/components/ui/scroll-area";
import { FacetListSection, FacetRow } from "~/components/ui/facet-list";
import { ValueSelect } from "~/components/ui/value-select";
import { UnifiedCountryFlag } from "~/components/shared/flags/UnifiedCountryFlag";
import { api } from "~/trpc/react";
import { ALL_REALMS } from "~/lib/realms/realm-ids";
import { cn } from "~/lib/utils";
import { CountryGrowthEditor } from "./CountryGrowthEditor";
import { computeSandboxProjection, type MockEffect } from "./country-inspector-calc";
import { buildFormulaFlow, FormulaNodeDetails } from "./country-inspector-nodes";

export function CountryInspector() {
  const [selectedCountryId, setSelectedCountryId] = useState<string>("");
  const [searchQuery, setSearchQuery] = useState("");
  const [showDropdown, setShowDropdown] = useState(false);

  // Sandbox controls state
  const [yearsElapsed, setYearsElapsed] = useState<number>(0);
  const [localMultiplier, setLocalMultiplier] = useState<number>(1.0);
  const [mockEffects, setMockEffects] = useState<MockEffect[]>([]);
  const [disabledEffects, setDisabledEffects] = useState<Record<string, boolean>>({});

  // Mock effect form state
  const [newEffectType, setNewEffectType] = useState<string>("gdp_adjustment");
  const [newEffectValue, setNewEffectValue] = useState<string>("5"); // in %
  const [newEffectDesc, setNewEffectDesc] = useState<string>("");

  // Selected node tracking
  const [selectedNodeId, setSelectedNodeId] = useState<string>("baseline");

  // Fetch list of countries
  const { data: countryList } = api.countries.getSelectList.useQuery(
    { limit: 1000, realm: ALL_REALMS }, // every realm's nations (Ixnay alone is ~150)
    { refetchOnWindowFocus: false }
  );

  // Filter country selection list
  const filteredCountries = useMemo(() => {
    if (!countryList) return [];
    if (!searchQuery) return countryList;
    const q = searchQuery.toLowerCase();
    return countryList.filter((c) => c.name.toLowerCase().includes(q));
  }, [countryList, searchQuery]);

  // Fetch full details of selected country
  const { data: countryData, isLoading: isCountryLoading } =
    api.countries.getByIdWithEconomicData.useQuery(
      { id: selectedCountryId },
      { enabled: !!selectedCountryId, refetchOnWindowFocus: false }
    );

  // Fetch global config constants
  const { data: globalConfig } = api.admin.getConfig.useQuery(undefined, {
    refetchOnWindowFocus: false,
  });

  // Set default selected country on load
  useEffect(() => {
    if (countryList && countryList.length > 0 && !selectedCountryId) {
      setSelectedCountryId(countryList[0]!.id);
    }
  }, [countryList, selectedCountryId]);

  // Reset sandbox when switching countries
  useEffect(() => {
    setYearsElapsed(0);
    setLocalMultiplier(1.0);
    setMockEffects([]);
    setDisabledEffects({});
    // oxlint-disable-next-line
  }, [selectedCountryId]);

  // Perform full calculation steps client-side based on the sliders & effects state
  const calculation = useMemo(
    () =>
      computeSandboxProjection({
        countryData,
        globalConfig,
        localMultiplier,
        mockEffects,
        disabledEffects,
        yearsElapsed,
      }),
    [countryData, globalConfig, localMultiplier, mockEffects, disabledEffects, yearsElapsed]
  );

  const flowData = useMemo(
    () => (calculation ? buildFormulaFlow(calculation) : { nodes: [], edges: [] }),
    [calculation]
  );

  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);

  useEffect(() => {
    if (flowData.nodes.length > 0) {
      setNodes(flowData.nodes.map((n) => ({ ...n, selected: n.id === selectedNodeId })));
      setEdges(flowData.edges);
    }
  }, [flowData.nodes, flowData.edges, selectedNodeId, setNodes, setEdges]);

  // Handle mock effect creation
  const handleAddMockEffect = (e: React.FormEvent) => {
    e.preventDefault();
    const parsedVal = parseFloat(newEffectValue) / 100;
    if (isNaN(parsedVal)) return;

    const mock: MockEffect = {
      id: `mock-${Date.now()}`,
      type: newEffectType,
      value: parsedVal,
      description: newEffectDesc || `Mock ${newEffectType.replace("_", " ")} (${newEffectValue}%)`,
      duration: 5,
    };

    setMockEffects((prev) => [...prev, mock]);
    setNewEffectDesc("");
  };

  const handleRemoveMockEffect = (id: string) => {
    setMockEffects((prev) => prev.filter((eff) => eff.id !== id));
  };

  // Toggle database effect active state in simulation
  const handleToggleDbEffect = (id: string) => {
    setDisabledEffects((prev) => ({
      ...prev,
      [id]: !prev[id],
    }));
  };

  const handleNodeClick = (_event: React.MouseEvent, node: any) => {
    setSelectedNodeId(node.id);
  };

  return (
    <div className="space-y-6">
      <div className="border-separator flex flex-col justify-between gap-4 border-b pb-5 sm:flex-row sm:items-center">
        <div className="space-y-1">
          <h3 className="text-label text-title-3 flex items-center gap-2">
            <Calculator className="text-indigo h-5 w-5" />
            Country calculation pipeline inspector
          </h3>
          <p className="text-label-secondary text-footnote">
            Select a nation to analyze base metrics, growth configurations, caps, and storyteller
            adjustments.
          </p>
        </div>

        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <div className="relative w-full sm:w-[240px]">
            <div className="relative">
              <Search className="text-label-secondary absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
              <Input
                placeholder="Select country..."
                value={searchQuery}
                onFocus={() => setShowDropdown(true)}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setShowDropdown(true);
                }}
                className="pl-9"
              />
            </div>

            {showDropdown && (
              <div className="border-separator bg-surface-elevated text-label rounded-control absolute right-0 left-0 z-50 mt-2 border">
                <ScrollArea className="h-[220px]">
                  <div className="p-1">
                    <FacetListSection variant="plain" aria-label="Countries">
                      {filteredCountries.map((c) => (
                        <FacetRow
                          key={c.id}
                          onClick={() => {
                            setSelectedCountryId(c.id);
                            setSearchQuery(c.name);
                            setShowDropdown(false);
                          }}
                          selected={selectedCountryId === c.id}
                          accessory="check"
                          leading={
                            <UnifiedCountryFlag countryName={c.name} flagUrl={c.flag} size="xs" />
                          }
                          title={c.name}
                          trailing={
                            <span className="text-label-secondary text-footnote">
                              {c.economicTier}
                            </span>
                          }
                        />
                      ))}
                    </FacetListSection>
                    {filteredCountries.length === 0 && (
                      <div className="text-label-secondary text-footnote py-3 text-center">
                        No matching countries.
                      </div>
                    )}
                  </div>
                </ScrollArea>
              </div>
            )}
          </div>
        </div>
      </div>

      {isCountryLoading ? (
        <div className="flex flex-col items-center justify-center py-24">
          <Loader2 className="text-tint h-8 w-8 animate-spin" />
          <p className="text-label-secondary text-footnote mt-3">Loading Country Parameters...</p>
        </div>
      ) : countryData && calculation ? (
        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
          <div className="space-y-6 lg:col-span-4">
            <div className="border-separator bg-fill-4 rounded-row flex items-center gap-3 border p-4">
              <UnifiedCountryFlag
                countryName={countryData.name}
                flagUrl={countryData.flag}
                size="lg"
              />
              <div>
                <h4 className="text-label text-headline">{countryData.name}</h4>
                <div className="text-label-secondary text-footnote space-y-0.5">
                  <div>Region: {countryData.region || "Global"}</div>
                  <div>Baseline: {calculation.baseline.date.toLocaleDateString()}</div>
                </div>
              </div>
            </div>

            <CountryGrowthEditor countryId={selectedCountryId} />

            <div className="border-separator bg-fill-4 rounded-row space-y-5 border p-4">
              <div className="space-y-2">
                <div className="text-caption flex items-center justify-between">
                  <Label className="text-label">Target projection timeline</Label>
                  <span className="text-orange tabular-nums">+{yearsElapsed.toFixed(1)} yrs</span>
                </div>
                <Slider
                  value={[yearsElapsed]}
                  onValueChange={([v]) => setYearsElapsed(v!)}
                  min={0}
                  max={20}
                  step={0.5}
                />
                <div className="text-label-secondary text-footnote flex justify-between">
                  <span>Baseline ({calculation.baseline.date.getFullYear()})</span>
                  <span>
                    +{yearsElapsed.toFixed(1)} yrs (
                    {calculation.baseline.date.getFullYear() + Math.floor(yearsElapsed)})
                  </span>
                </div>
              </div>

              <div className="border-separator space-y-2 border-t pt-4">
                <div className="text-caption flex items-center justify-between">
                  <Label className="text-label">Local growth multiplier</Label>
                  <span className="text-yellow tabular-nums">{localMultiplier.toFixed(2)}x</span>
                </div>
                <Slider
                  value={[localMultiplier]}
                  onValueChange={([v]) => setLocalMultiplier(v!)}
                  min={0.5}
                  max={2.0}
                  step={0.05}
                />
                <div className="text-label-secondary text-footnote flex justify-between">
                  <span>0.50x Penalty</span>
                  <span>1.0x Normal</span>
                  <span>2.00x Boost</span>
                </div>
              </div>
            </div>

            <div className="border-separator bg-fill-4 rounded-row space-y-3 border p-4">
              <Label className="text-label text-caption block">Active database effects</Label>
              {countryData.storytellerEffects && countryData.storytellerEffects.length > 0 ? (
                <div className="max-h-[140px] space-y-2 overflow-y-auto pr-1">
                  {countryData.storytellerEffects.map((eff: any) => {
                    const isDisabled = !!disabledEffects[eff.id];
                    return (
                      <div
                        key={eff.id}
                        className={cn(
                          "rounded-control-sm flex items-center justify-between border p-2 transition-colors",
                          isDisabled
                            ? "bg-fill-4 border-separator opacity-50"
                            : "bg-fill-4 border-separator"
                        )}
                      >
                        <div className="text-footnote max-w-[170px] truncate">
                          <div className="truncate font-semibold">
                            {eff.description || `${eff.inputType} effect`}
                          </div>
                          <div className="text-label-secondary text-footnote">
                            {eff.inputType.replace("_", " ")}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="text-caption tabular-nums">
                            {eff.value >= 0 ? "+" : ""}
                            {(eff.value * 100).toFixed(1)}%
                          </span>
                          <Button
                            size="sm"
                            variant={isDisabled ? "secondary" : "ghost"}
                            onClick={() => handleToggleDbEffect(eff.id)}
                            className={cn(!isDisabled && "text-destructive")}
                          >
                            {isDisabled ? "Enable" : "Disable"}
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="text-label-secondary text-footnote italic">
                  No active database storyteller events found for this country.
                </p>
              )}
            </div>

            <div className="border-separator bg-fill-4 rounded-row space-y-4 border p-4">
              <Label className="text-label text-caption block">Mock sandbox event</Label>
              <form onSubmit={handleAddMockEffect} className="space-y-3">
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <Label className="text-label-secondary text-footnote">Effect type</Label>
                    <ValueSelect
                      value={newEffectType}
                      onValueChange={setNewEffectType}
                      options={[
                        ["gdp_adjustment", "GDP Adjustment"],
                        ["population_adjustment", "Pop adjustment"],
                        ["growth_rate_modifier", "Growth rate mult"],
                        ["natural_disaster", "Natural Disaster (Direct)"],
                        ["trade_agreement", "Trade Agreement (Direct)"],
                        ["special_event", "Special Event (Direct)"],
                      ]}
                      size="sm"
                      itemClassName="text-footnote"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-label-secondary text-footnote">Value (%)</Label>
                    <Input
                      type="number"
                      value={newEffectValue}
                      onChange={(e) => setNewEffectValue(e.target.value)}
                      className="rounded-control-sm md:text-footnote h-(--control-height-sm) font-mono"
                      step="0.5"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <Label className="text-label-secondary text-footnote">Description / Label</Label>
                  <Input
                    placeholder="e.g. Technology Boom"
                    value={newEffectDesc}
                    onChange={(e) => setNewEffectDesc(e.target.value)}
                    className="rounded-control-sm md:text-footnote h-(--control-height-sm)"
                  />
                </div>

                <Button type="submit" size="sm" className="w-full">
                  <Plus className="mr-1 h-3.5 w-3.5" /> Add sandbox event
                </Button>
              </form>

              {mockEffects.length > 0 && (
                <div className="border-separator max-h-[140px] space-y-2 overflow-y-auto border-t pt-3 pr-1">
                  <h4 className="text-subhead text-indigo font-medium">Added mock effects</h4>
                  {mockEffects.map((eff) => (
                    <div
                      key={eff.id}
                      className="rounded-control-sm border-indigo/20 bg-indigo/5 text-footnote flex items-center justify-between border p-2"
                    >
                      <div className="max-w-[160px] truncate">
                        <div className="truncate font-semibold">{eff.description}</div>
                        <div className="text-footnote text-indigo">
                          {eff.type.replace("_", " ")}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-indigo font-semibold tabular-nums">
                          {eff.value >= 0 ? "+" : ""}
                          {(eff.value * 100).toFixed(1)}%
                        </span>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          onClick={() => handleRemoveMockEffect(eff.id)}
                          aria-label="Remove effect"
                          className="text-destructive"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Right React Flow + Details Inspector Column */}
          <div className="flex flex-col gap-6 lg:col-span-8">
            <CountryFormulaFlow
              nodes={nodes}
              edges={edges}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onNodeClick={handleNodeClick}
            />

            <div className="border-separator bg-surface rounded-row border p-5">
              {calculation && <FormulaNodeDetails calc={calculation} nodeId={selectedNodeId} />}
            </div>
          </div>
        </div>
      ) : (
        <div className="border-separator rounded-row border border-dashed py-24 text-center">
          <Calculator className="text-label-secondary mx-auto mb-3 h-10 w-10 opacity-60" />
          <h4 className="text-label text-headline">No country loaded</h4>
          <p className="text-label-secondary text-footnote mt-1">
            Search and select a country from the dropdown to start inspecting calculations.
          </p>
        </div>
      )}
    </div>
  );
}
