"use client";

import { useEffect, useState } from "react";
import { Check, WarningTriangle as AlertTriangle, Code as FileCode } from "iconoir-react";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetFooter,
} from "~/components/ui/sheet";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Checkbox } from "~/components/ui/checkbox";
import { Textarea } from "~/components/ui/textarea";
import { ValueSelect } from "~/components/ui/value-select";
import { Badge } from "~/components/ui/badge";
import { api } from "~/trpc/react";

interface TemplateEditorSheetProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  templateId: string | null;
  onSuccess: () => void;
}

const DOMAINS = [
  "economic",
  "political",
  "social",
  "military",
  "diplomatic",
  "infrastructure",
  "environmental",
] as const;

const CATEGORIES = [
  "economic",
  "diplomatic",
  "social",
  "governance",
  "security",
  "infrastructure",
] as const;

const SEVERITIES = ["critical", "high", "medium", "low"] as const;

const DEFAULT_TRIGGER = `{
  "and": [
    { "field": "publicApproval", "op": "<", "value": 45 },
    { "random": 0.4 }
  ]
}`;

const DEFAULT_RESPONSE = `[
  {
    "id": "option_a",
    "label": "Option A Title {{countryName}}",
    "description": "Describe the consequences of Option A.",
    "consequences": [
      {
        "targetModel": "Country",
        "targetField": "publicApproval",
        "operation": "add",
        "value": 5
      }
    ],
    "previewEffects": {
      "publicApproval": 5
    },
    "outcomeText": "Outcome resolution description."
  }
]`;

const NEW_TEMPLATE = {
  slug: "",
  title: "",
  description: "",
  longDescription: "",
  domain: "economic" as (typeof DOMAINS)[number],
  category: "governance" as (typeof CATEGORIES)[number],
  baseSeverity: "medium" as (typeof SEVERITIES)[number],
  baseUrgency: 50,
  deadlineDaysBase: "" as number | "",
  cooldownDays: 30,
  maxActivePerCountry: 1,
  triggerConditions: DEFAULT_TRIGGER,
  responseOptions: DEFAULT_RESPONSE,
  isActive: true,
  isGlobal: false,
};
type TemplateDraft = typeof NEW_TEMPLATE;

function isValidJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

const prettyJson = (text: string) =>
  isValidJson(text) ? JSON.stringify(JSON.parse(text), null, 2) : text;

export function TemplateEditorSheet({
  isOpen,
  onOpenChange,
  templateId,
  onSuccess,
}: TemplateEditorSheetProps) {
  const isEdit = !!templateId;

  const [draft, setDraft] = useState(NEW_TEMPLATE);
  const change = (changes: Partial<TemplateDraft>) => setDraft((prev) => ({ ...prev, ...changes }));
  const [formError, setFormError] = useState<string | null>(null);
  const triggerValid = isValidJson(draft.triggerConditions);
  const responseValid = isValidJson(draft.responseOptions);

  // Fetch Template (if Edit)
  const { data: template, isLoading: isQueryLoading } = api.nationalIssues.getTemplate.useQuery(
    { id: templateId ?? "" },
    { enabled: isOpen && isEdit }
  );

  const createMutation = api.nationalIssues.createTemplate.useMutation();
  const updateMutation = api.nationalIssues.updateTemplate.useMutation();

  // Load template fields on fetch
  useEffect(() => {
    if (template && isOpen) {
      setDraft({
        slug: template.slug,
        title: template.title,
        description: template.description,
        longDescription: template.longDescription ?? "",
        domain: template.domain as TemplateDraft["domain"],
        category: template.category as TemplateDraft["category"],
        baseSeverity: template.baseSeverity as TemplateDraft["baseSeverity"],
        baseUrgency: template.baseUrgency,
        deadlineDaysBase: template.deadlineDaysBase ?? "",
        cooldownDays: template.cooldownDays,
        maxActivePerCountry: template.maxActivePerCountry,
        triggerConditions: prettyJson(template.triggerConditions),
        responseOptions: prettyJson(template.responseOptions),
        isActive: template.isActive,
        isGlobal: template.isGlobal,
      });
    } else if (!isEdit && isOpen) {
      setDraft(NEW_TEMPLATE);
    }
    setFormError(null);
  }, [template, isOpen, isEdit]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!draft.slug) return setFormError("Slug is required.");
    if (!draft.title) return setFormError("Title is required.");
    if (!draft.description) return setFormError("Description is required.");
    if (!triggerValid) return setFormError("Trigger Conditions must be valid JSON.");
    if (!responseValid) return setFormError("Response Options must be valid JSON.");

    const payload = {
      ...draft,
      longDescription: draft.longDescription || undefined,
      deadlineDaysBase: draft.deadlineDaysBase === "" ? null : draft.deadlineDaysBase,
    };

    try {
      if (isEdit && templateId) {
        await updateMutation.mutateAsync({
          id: templateId,
          ...payload,
        });
      } else {
        await createMutation.mutateAsync(payload);
      }
      onSuccess();
      onOpenChange(false);
    } catch (err: any) {
      setFormError(err.message || "Failed to save template.");
    }
  };

  const isPending = createMutation.isPending || updateMutation.isPending;

  return (
    <Sheet open={isOpen} onOpenChange={onOpenChange}>
      <SheetContent className="w-full max-w-xl overflow-y-auto sm:max-w-xl">
        <SheetHeader className="mb-4">
          <SheetTitle>
            {isEdit ? `Edit Template: ${draft.slug}` : "Create Issue Template"}
          </SheetTitle>
          <SheetDescription>
            {isEdit
              ? "Update this template configuration. Fields persist immediately on submit."
              : "Create a new event/decision template for the engine."}
          </SheetDescription>
        </SheetHeader>

        {isOpen && isEdit && isQueryLoading ? (
          <div className="text-footnote text-label-secondary py-8 text-center">
            Loading template details...
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4 pb-8">
            {formError && (
              <div className="rounded-control-sm border-red/20 bg-red/10 text-footnote text-red flex items-center gap-2 border p-2">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-subhead text-label-secondary mb-1 block">
                  Slug (Unique identifier)
                </label>
                <Input
                  value={draft.slug}
                  onChange={(e) =>
                    change({ slug: e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, "") })
                  }
                  placeholder="e.g. workers_strike"
                  disabled={isEdit}
                  required
                  className="rounded-control-sm md:text-footnote h-(--control-height-sm)"
                />
              </div>
              <div>
                <label className="text-subhead text-label-secondary mb-1 block">Title</label>
                <Input
                  value={draft.title}
                  onChange={(e) => change({ title: e.target.value })}
                  placeholder="Workers Strike in {{sectorName}}"
                  required
                  className="rounded-control-sm md:text-footnote h-(--control-height-sm)"
                />
              </div>
            </div>

            <div>
              <label className="text-subhead text-label-secondary mb-1 block">Description</label>
              <Textarea
                value={draft.description}
                onChange={(e) => change({ description: e.target.value })}
                placeholder="Labor unions in {{countryName}} are threatening a general strike..."
                required
                rows={2}
                className="md:text-footnote"
              />
            </div>

            <div>
              <label className="text-subhead text-label-secondary mb-1 block">
                Long Description (Optional)
              </label>
              <Textarea
                value={draft.longDescription}
                onChange={(e) => change({ longDescription: e.target.value })}
                placeholder="Union leaders demand a {{percentageMedium}}% wage increase..."
                rows={3}
                className="md:text-footnote"
              />
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="text-subhead text-label-secondary mb-1 block">Domain</label>
                <ValueSelect
                  value={draft.domain}
                  onValueChange={(domain) => change({ domain })}
                  options={DOMAINS.map((d) => [d, d] as const)}
                  size="sm"
                  itemClassName="text-footnote focus:bg-fill-4 focus:text-label"
                />
              </div>

              <div>
                <label className="text-subhead text-label-secondary mb-1 block">Category</label>
                <ValueSelect
                  value={draft.category}
                  onValueChange={(category) => change({ category })}
                  options={CATEGORIES.map((c) => [c, c] as const)}
                  size="sm"
                  itemClassName="text-footnote focus:bg-fill-4 focus:text-label"
                />
              </div>

              <div>
                <label className="text-subhead text-label-secondary mb-1 block">Severity</label>
                <ValueSelect
                  value={draft.baseSeverity}
                  onValueChange={(baseSeverity) => change({ baseSeverity })}
                  options={SEVERITIES.map((s) => [s, s.toUpperCase()] as const)}
                  size="sm"
                  itemClassName="text-footnote focus:bg-fill-4 focus:text-label"
                />
              </div>
            </div>

            <div className="grid grid-cols-4 gap-2">
              <div>
                <label className="text-subhead text-label-secondary mb-1 block">
                  Urgency (0-100)
                </label>
                <Input
                  type="number"
                  min={0}
                  max={100}
                  value={draft.baseUrgency}
                  onChange={(e) => change({ baseUrgency: Number(e.target.value) })}
                  className="rounded-control-sm md:text-footnote h-(--control-height-sm)"
                />
              </div>

              <div>
                <label className="text-subhead text-label-secondary mb-1 block">
                  Deadline (Days)
                </label>
                <Input
                  type="number"
                  min={1}
                  value={draft.deadlineDaysBase}
                  onChange={(e) =>
                    change({
                      deadlineDaysBase: e.target.value === "" ? "" : Number(e.target.value),
                    })
                  }
                  placeholder="None"
                  className="rounded-control-sm md:text-footnote h-(--control-height-sm)"
                />
              </div>

              <div>
                <label className="text-subhead text-label-secondary mb-1 block">
                  Cooldown (Days)
                </label>
                <Input
                  type="number"
                  min={1}
                  value={draft.cooldownDays}
                  onChange={(e) => change({ cooldownDays: Number(e.target.value) })}
                  className="rounded-control-sm md:text-footnote h-(--control-height-sm)"
                />
              </div>

              <div>
                <label className="text-subhead text-label-secondary mb-1 block">Max active</label>
                <Input
                  type="number"
                  min={1}
                  value={draft.maxActivePerCountry}
                  onChange={(e) => change({ maxActivePerCountry: Number(e.target.value) })}
                  className="rounded-control-sm md:text-footnote h-(--control-height-sm)"
                />
              </div>
            </div>

            <div className="flex gap-4">
              <label className="text-caption flex cursor-pointer items-center gap-2">
                <Checkbox
                  checked={draft.isActive}
                  onCheckedChange={(checked) => change({ isActive: checked === true })}
                />
                <span>Active template</span>
              </label>

              <label className="text-caption flex cursor-pointer items-center gap-2">
                <Checkbox
                  checked={draft.isGlobal}
                  onCheckedChange={(checked) => change({ isGlobal: checked === true })}
                />
                <span>Is global event</span>
              </label>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label className="text-subhead text-label-secondary flex items-center gap-2">
                  <FileCode className="text-label-secondary h-3.5 w-3.5" />
                  Trigger Conditions (JSON Expression Tree)
                </label>
                <Badge
                  variant="outline"
                  className={`text-footnote px-1 py-0 ${triggerValid ? "border-green/20 bg-green/10 text-green" : "border-red/20 bg-red/10 text-red"}`}
                >
                  {triggerValid ? <Check className="mr-0.5 inline-block h-3 w-3" /> : null}
                  {triggerValid ? "Valid JSON" : "Invalid JSON"}
                </Badge>
              </div>
              <Textarea
                value={draft.triggerConditions}
                onChange={(e) => change({ triggerConditions: e.target.value })}
                rows={5}
                className="md:text-footnote font-mono"
              />
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label className="text-subhead text-label-secondary flex items-center gap-2">
                  <FileCode className="text-label-secondary h-3.5 w-3.5" />
                  Response Options (JSON Option Array)
                </label>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => change({ responseOptions: prettyJson(DEFAULT_RESPONSE) })}
                  >
                    Prefill template
                  </Button>
                  <Badge
                    variant="outline"
                    className={`text-footnote px-1 py-0 ${responseValid ? "border-green/20 bg-green/10 text-green" : "border-red/20 bg-red/10 text-red"}`}
                  >
                    {responseValid ? <Check className="mr-0.5 inline-block h-3 w-3" /> : null}
                    {responseValid ? "Valid JSON" : "Invalid JSON"}
                  </Badge>
                </div>
              </div>
              <Textarea
                value={draft.responseOptions}
                onChange={(e) => change({ responseOptions: e.target.value })}
                rows={8}
                className="md:text-footnote font-mono"
              />
            </div>

            <SheetFooter className="border-separator mt-6 flex gap-2 border-t pt-4">
              <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={isPending || !triggerValid || !responseValid}>
                {isPending ? "Saving..." : isEdit ? "Update Template" : "Create Template"}
              </Button>
            </SheetFooter>
          </form>
        )}
      </SheetContent>
    </Sheet>
  );
}
