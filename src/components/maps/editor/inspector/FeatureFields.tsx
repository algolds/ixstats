"use client";

import { useId } from "react";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Switch } from "~/components/ui/switch";
import { Textarea } from "~/components/ui/textarea";
import { OptionSelect } from "~/components/maps/shared/OptionSelect";
import type { FieldDef, FieldValue, FieldValues } from "~/lib/maps/editor/feature-fields";

interface FeatureFieldsProps {
  fields: readonly FieldDef[];
  values: FieldValues;
  /** Every keystroke or pick */
  onChange: (key: string, value: FieldValue) => void;
  /**
   * Saves a placed feature's field: text on Enter or leaving it, choices at once. Absent while placing, where
   * nothing saves until Add.
   */
  onCommit?: (key: string, value: FieldValue) => void;
  disabled?: boolean;
}

const toNumber = (raw: string) => (raw.trim() === "" ? undefined : Number(raw));

function Field({ def, value, onChange, onCommit, disabled }: {
  def: FieldDef;
  value: FieldValue;
  onChange: FeatureFieldsProps["onChange"];
  onCommit?: FeatureFieldsProps["onCommit"];
  disabled?: boolean;
}) {
  const id = useId();
  const pick = (next: FieldValue) => {
    onChange(def.key, next);
    onCommit?.(def.key, next);
  };
  const commitOnKey = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && def.kind !== "textarea") onCommit?.(def.key, value);
  };

  if (def.kind === "switch") {
    return (
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor={id} className="text-subhead">
          {def.label}
        </Label>
        <Switch id={id} checked={value === true} disabled={disabled} onCheckedChange={pick} />
      </div>
    );
  }

  const control = (() => {
    if (def.kind === "select") {
      return (
        <OptionSelect
          aria-label={def.label}
          value={value === undefined ? undefined : String(value)}
          options={def.options ?? []}
          disabled={disabled}
          onValueChange={(v) => pick(typeof value === "number" ? Number(v) : v)}
        />
      );
    }
    const shared = {
      id,
      disabled,
      placeholder: def.placeholder,
      onBlur: () => onCommit?.(def.key, value),
      onKeyDown: commitOnKey,
    };
    if (def.kind === "textarea") {
      return (
        <Textarea {...shared} rows={3} value={String(value ?? "")} onChange={(e) => onChange(def.key, e.target.value)} />
      );
    }
    return (
      <Input
        {...shared}
        type={def.kind === "number" ? "number" : "text"}
        inputMode={def.kind === "number" ? "numeric" : undefined}
        value={value === undefined ? "" : String(value)}
        onChange={(e) => onChange(def.key, def.kind === "number" ? toNumber(e.target.value) : e.target.value)}
      />
    );
  })();

  return (
    <div className="space-y-1">
      <Label htmlFor={id} className="text-subhead">
        {def.label}
      </Label>
      {control}
    </div>
  );
}

/** A feature type's fields, in the 8px field rhythm of an input card. */
export function FeatureFields({ fields, values, onChange, onCommit, disabled }: FeatureFieldsProps) {
  return (
    <div className="space-y-2">
      {fields.map((def) => (
        <Field
          key={def.key}
          def={def}
          value={values[def.key]}
          onChange={onChange}
          onCommit={onCommit}
          disabled={disabled}
        />
      ))}
    </div>
  );
}
