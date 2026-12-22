"use client";

import { useState, type ReactNode } from "react";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "~/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "~/components/ui/tabs";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Textarea } from "~/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { ValueSelect } from "~/components/ui/value-select";
import { Settings, Page as FileText, List, Archery as Target } from "iconoir-react";
import {
  SCENARIO_TYPES,
  RELATIONSHIP_LEVELS,
  DIFFICULTY_LEVELS,
  TIME_FRAMES,
} from "~/lib/admin/diplomatic-scenario-transforms";
import type { DiplomaticScenariosAdmin } from "~/hooks/admin/useDiplomaticScenariosAdmin";
import { DiplomaticChoiceEditor } from "./DiplomaticChoiceEditor";
import { assetUrl } from "~/lib/base-path";

type FormProps = Pick<DiplomaticScenariosAdmin, "formData" | "setFormData">;

const TABS = [
  { id: "general", label: "General", icon: Settings },
  { id: "narrative", label: "Narrative", icon: FileText },
  { id: "choices", label: "Choices", icon: List },
  { id: "metadata", label: "Metadata", icon: Target },
];

const STATUSES = [
  { value: "active", label: "Active" },
  { value: "pending", label: "Pending" },
  { value: "expired", label: "Expired" },
];

/** The add/edit sheet; the panel mounts it only while it is open. */
export function DiplomaticScenarioFormDialog({ admin }: { admin: DiplomaticScenariosAdmin }) {
  const { formData, setFormData, isPending, handleCloseDialog } = admin;
  const isEditing = !!admin.editingScenario;

  return (
    <Sheet open onOpenChange={handleCloseDialog}>
      <SheetContent size="wide" className="flex flex-col overflow-hidden">
        <SheetHeader>
          <SheetTitle>{isEditing ? "Edit Scenario" : "Add Scenario"}</SheetTitle>
          <SheetDescription>
            Configure diplomatic scenario template with player choices
          </SheetDescription>
        </SheetHeader>

        <Tabs
          value={admin.activeTab}
          onValueChange={admin.setActiveTab}
          className="flex flex-1 flex-col overflow-hidden"
        >
          <TabsList className="border-separator flex shrink-0 gap-2 overflow-x-auto border-b pb-2">
            {TABS.map(({ id, label, icon: Icon }) => (
              <TabsTrigger key={id} value={id} className="flex items-center gap-2">
                <Icon className="h-4 w-4" />
                {label}
              </TabsTrigger>
            ))}
          </TabsList>

          <div className="mt-4 flex-1 overflow-y-auto">
            <TabsContent value="general">
              <GeneralTab
                formData={formData}
                setFormData={setFormData}
                countries={admin.countries}
              />
            </TabsContent>
            <TabsContent value="narrative">
              <NarrativeTab formData={formData} setFormData={setFormData} />
            </TabsContent>
            <TabsContent value="choices">
              <DiplomaticChoiceEditor admin={admin} />
            </TabsContent>
            <TabsContent value="metadata">
              <MetadataTab formData={formData} setFormData={setFormData} />
            </TabsContent>
          </div>
        </Tabs>

        <SheetFooter className="border-separator shrink-0 border-t pt-4">
          <Button variant="ghost" onClick={handleCloseDialog}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            onClick={admin.handleSave}
            disabled={
              !formData.title ||
              !formData.narrative ||
              !formData.country1Id ||
              !formData.country2Id ||
              isPending
            }
          >
            {isPending ? "Saving..." : isEditing ? "Update Scenario" : "Create Scenario"}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

function Field({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div>
      <label className="text-label text-body mb-2 block font-medium">{label}</label>
      {children}
    </div>
  );
}

function SelectField({
  label,
  field,
  options,
  formData,
  setFormData,
}: FormProps & {
  label: string;
  field: "type" | "relationshipState" | "difficulty" | "timeFrame" | "status";
  options: { value: string; label: string }[];
}) {
  return (
    <Field label={label}>
      <ValueSelect
        value={formData[field]}
        onValueChange={(value) => setFormData((prev) => ({ ...prev, [field]: value }))}
        options={options.map((option) => [option.value, option.label] as const)}
      />
    </Field>
  );
}

/** A 0-100 number, with its value repeated in the label. */
function ScoreField({
  label,
  field,
  hint,
  formData,
  setFormData,
}: FormProps & {
  label: string;
  field: "relationshipStrength" | "culturalImpact" | "diplomaticRisk" | "economicCost";
  hint?: string;
}) {
  return (
    <Field label={`${label}: ${formData[field]}`}>
      <Input
        type="number"
        value={formData[field]}
        onChange={(e) =>
          setFormData((prev) => ({ ...prev, [field]: parseFloat(e.target.value) || 0 }))
        }
        min={0}
        max={100}
      />
      {hint && <p className="text-label-secondary text-footnote mt-1">{hint}</p>}
    </Field>
  );
}

interface CountryOption {
  id: string;
  name: string;
  shortName?: string | null;
  continent?: string | null;
  economicTier?: string | null;
  flagUrl?: string | null;
}

function CountryFlag({ country }: { country: CountryOption }) {
  if (!country.flagUrl) return null;
  return (
    <img
      src={assetUrl(country.flagUrl) ?? undefined}
      alt={country.name}
      className="h-4 w-6 object-cover"
    />
  );
}

/** Country select with a search box over name, short name and continent. */
function CountryPicker({
  label,
  value,
  onChange,
  countries,
}: {
  label: string;
  value: string;
  onChange: (id: string) => void;
  countries: CountryOption[];
}) {
  const [search, setSearch] = useState("");
  const term = search.toLowerCase();
  const matches = countries.filter(
    (c) => !term || [c.name, c.shortName, c.continent].some((s) => s?.toLowerCase().includes(term))
  );
  const selected = countries.find((c) => c.id === value);

  return (
    <Field label={label}>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger>
          <SelectValue placeholder="Select country...">
            {selected && (
              <div className="flex items-center gap-2">
                <CountryFlag country={selected} />
                <span className="truncate">{selected.name}</span>
              </div>
            )}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          <div className="border-separator border-b p-2">
            <Input
              placeholder="Search countries..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="rounded-control-sm md:text-footnote h-(--control-height-sm)"
              onClick={(e) => e.stopPropagation()}
            />
          </div>
          <div className="max-h-[300px] overflow-y-auto">
            {matches.length === 0 ? (
              <div className="text-label-secondary text-body py-6 text-center">
                No countries found
              </div>
            ) : (
              matches.map((country) => (
                <SelectItem key={country.id} value={country.id}>
                  <div className="flex items-center gap-2">
                    <CountryFlag country={country} />
                    <span className="flex-1 truncate">{country.name}</span>
                    <span className="text-label-secondary text-footnote">
                      {country.economicTier || "N/A"}
                    </span>
                  </div>
                </SelectItem>
              ))
            )}
          </div>
        </SelectContent>
      </Select>
      {selected && (
        <p className="text-label-secondary text-footnote mt-1">
          {selected.continent} • {selected.economicTier || "No tier"}
        </p>
      )}
    </Field>
  );
}

function GeneralTab({ countries, ...form }: FormProps & { countries: CountryOption[] }) {
  const { formData, setFormData } = form;
  return (
    <div className="space-y-4">
      <SelectField label="Scenario Type *" field="type" options={SCENARIO_TYPES} {...form} />

      <Field label="Title *">
        <Input
          value={formData.title}
          onChange={(e) => setFormData((prev) => ({ ...prev, title: e.target.value }))}
          placeholder="e.g., Border Patrol Incident Escalates Tensions"
          maxLength={500}
        />
      </Field>

      <div className="grid grid-cols-2 gap-4">
        <CountryPicker
          label="Country 1 *"
          value={formData.country1Id}
          onChange={(id) => setFormData((prev) => ({ ...prev, country1Id: id }))}
          countries={countries}
        />
        <CountryPicker
          label="Country 2 *"
          value={formData.country2Id}
          onChange={(id) => setFormData((prev) => ({ ...prev, country2Id: id }))}
          countries={countries}
        />
      </div>

      <div className="grid grid-cols-2 gap-4">
        <SelectField
          label="Relationship level"
          field="relationshipState"
          options={RELATIONSHIP_LEVELS}
          {...form}
        />
        <ScoreField label="Relationship Strength" field="relationshipStrength" {...form} />
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <SelectField label="Difficulty" field="difficulty" options={DIFFICULTY_LEVELS} {...form} />
        <SelectField label="Time frame" field="timeFrame" options={TIME_FRAMES} {...form} />
        <SelectField label="Status" field="status" options={STATUSES} {...form} />
      </div>
    </div>
  );
}

function NarrativeTab({ formData, setFormData }: FormProps) {
  return (
    <div className="space-y-4">
      <Field label="Narrative *">
        <Textarea
          value={formData.narrative}
          onChange={(e) => setFormData((prev) => ({ ...prev, narrative: e.target.value }))}
          placeholder="Narrative describing the scenario (3-5 paragraphs)..."
          rows={15}
        />
        <p className="text-label-secondary text-footnote mt-1">
          Provide context, situation, implications, and urgency. This will be displayed to players.
        </p>
      </Field>
    </div>
  );
}

function MetadataTab(form: FormProps) {
  const hint = "0-100 scale";
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <ScoreField label="Cultural Impact" field="culturalImpact" hint={hint} {...form} />
        <ScoreField label="Diplomatic Risk" field="diplomaticRisk" hint={hint} {...form} />
        <ScoreField label="Economic Cost" field="economicCost" hint={hint} {...form} />
      </div>

      <div className="rounded-control border-blue/20 bg-blue/10 border p-4">
        <h4 className="text-label text-body mb-2 font-medium">Scenario guidelines</h4>
        <ul className="text-label-secondary text-footnote space-y-1">
          <li>• Cultural Impact: How much this affects cultural ties and mutual understanding</li>
          <li>• Diplomatic Risk: Potential for relationship damage or escalation</li>
          <li>• Economic Cost: Financial resources required to address the scenario</li>
          <li>• Time Frame determines expiry duration (3-30 days)</li>
          <li>• Difficulty affects AI selection probability and rewards</li>
        </ul>
      </div>
    </div>
  );
}
