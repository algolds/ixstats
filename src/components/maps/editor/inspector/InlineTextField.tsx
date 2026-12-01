"use client";

import { useId, useState } from "react";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";

interface InlineTextFieldProps {
  label: string;
  value: string;
  /** Saves the new value; a thrown error is shown under the field and the edit stays */
  onCommit: (value: string) => Promise<unknown> | void;
  placeholder?: string;
  disabled?: boolean;
}

/**
 * A field that saves itself: Enter or leaving the field saves when the text changed, Escape puts the saved value back.
 * No Save button; errors show inline. Key it by `value` so a save elsewhere refreshes the draft.
 */
export function InlineTextField({ label, value, onCommit, placeholder, disabled }: InlineTextFieldProps) {
  const id = useId();
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState<string | null>(null);

  const commit = async () => {
    const next = draft.trim();
    if (next === value.trim()) return;
    try {
      setError(null);
      await onCommit(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save");
    }
  };

  return (
    <div className="space-y-1">
      <Label htmlFor={id} className="text-subhead">
        {label}
      </Label>
      <Input
        id={id}
        value={draft}
        placeholder={placeholder}
        disabled={disabled}
        aria-invalid={!!error}
        aria-describedby={error ? `${id}-error` : undefined}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => void commit()}
        onKeyDown={(e) => {
          if (e.key === "Enter") void commit();
          if (e.key === "Escape") {
            setDraft(value);
            setError(null);
          }
        }}
      />
      {error && (
        <p id={`${id}-error`} className="text-destructive text-footnote">
          {error}
        </p>
      )}
    </div>
  );
}
