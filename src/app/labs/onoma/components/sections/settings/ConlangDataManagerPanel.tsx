"use client";

// Local storage data management, backup export, restore import, cache clearer

import { Card } from "~/components/ui/card";
import React from "react";
import { Download, Upload, Trash as Trash2 } from "iconoir-react";
import { useNotify } from "~/hooks/useNotify";
import {
  NAME_OVERRIDES_KEY,
  PHONOLOGY_RULES_KEY,
  OVERRIDES_UPDATED_EVENT,
} from "~/lib/onoma/ipa-overrides";
import {
  backupVoiceSettings,
  restoreVoiceSettings,
  type VoiceSettings,
} from "~/lib/onoma/voice-settings";
import { Button } from "~/components/ui/button";

interface ConlangDataManagerPanelProps {
  onVoiceSettingsRestored: (restored: Partial<VoiceSettings>) => void;
}

export function ConlangDataManagerPanel({ onVoiceSettingsRestored }: ConlangDataManagerPanelProps) {
  const notify = useNotify();

  // Export local conlang data as a JSON file
  const handleExportData = () => {
    if (typeof window === "undefined") return;
    const backup = {
      nameOverrides: JSON.parse(localStorage.getItem(NAME_OVERRIDES_KEY) || "{}"),
      phonologyRules: JSON.parse(localStorage.getItem(PHONOLOGY_RULES_KEY) || "{}"),
      lexiconDefinitions: JSON.parse(localStorage.getItem("onoma-lexicon-definitions") || "{}"),
      ...backupVoiceSettings(),
      exportedAt: new Date().toISOString(),
    };

    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `onoma-conlang-backup-${new Date().toISOString().split("T")[0]}.json`;
    link.click();
    URL.revokeObjectURL(url);
    notify.success("Conlang data exported successfully.");
  };

  // Import local conlang data from a JSON file
  const handleImportData = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (typeof window === "undefined" || !e.target.files?.[0]) return;
    const file = e.target.files[0];
    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const raw = event.target?.result as string;
        const backup = JSON.parse(raw);

        if (backup && typeof backup === "object") {
          if (backup.nameOverrides) {
            localStorage.setItem(NAME_OVERRIDES_KEY, JSON.stringify(backup.nameOverrides));
          }
          if (backup.phonologyRules) {
            localStorage.setItem(PHONOLOGY_RULES_KEY, JSON.stringify(backup.phonologyRules));
          }
          if (backup.lexiconDefinitions) {
            localStorage.setItem(
              "onoma-lexicon-definitions",
              JSON.stringify(backup.lexiconDefinitions)
            );
          }
          onVoiceSettingsRestored(restoreVoiceSettings(backup));

          // Trigger update events
          window.dispatchEvent(new Event(OVERRIDES_UPDATED_EVENT));
          window.dispatchEvent(new Event("onoma-definitions-updated"));
          notify.success("Conlang settings imported successfully.");
        } else {
          notify.error("Invalid backup file format.");
        }
      } catch {
        notify.error("Failed to parse backup file.");
      }
    };
    reader.readAsText(file);
  };

  // Reset/Clear conlang data
  const handleClearData = (key: "all" | "overrides" | "rules" | "definitions") => {
    if (typeof window === "undefined") return;
    if (key === "all" || key === "overrides") {
      localStorage.removeItem(NAME_OVERRIDES_KEY);
    }
    if (key === "all" || key === "rules") {
      localStorage.removeItem(PHONOLOGY_RULES_KEY);
    }
    if (key === "all" || key === "definitions") {
      localStorage.removeItem("onoma-lexicon-definitions");
    }
    window.dispatchEvent(new Event(OVERRIDES_UPDATED_EVENT));
    window.dispatchEvent(new Event("onoma-definitions-updated"));
    notify.success("Selected data cleared from this browser.");
  };

  return (
    <Card padding="none" className="space-y-4 p-4 text-left">
      <h4 className="text-label text-subhead">Browser conlang data manager</h4>
      <p className="text-label-secondary text-caption leading-normal">
        All conlang dictionary definitions, custom pronunciation rules, and overrides are stored
        device-locally. Use these controls to backup, restore, or clear your data.
      </p>

      <div className="grid gap-3 pt-1 sm:grid-cols-3">
        <Button variant="outline" size="sm" onClick={handleExportData} className="justify-center">
          <Download className="text-tint h-3.5 w-3.5" /> Export backup file
        </Button>

        <label className="border-separator bg-background text-label hover:bg-fill-3 rounded-control text-footnote flex cursor-pointer items-center justify-center gap-2 border px-3 py-2 font-medium transition-colors select-none">
          <Upload className="text-green h-3.5 w-3.5" /> Import backup file
          <input type="file" accept=".json" onChange={handleImportData} className="hidden" />
        </label>

        <Button
          variant="outline"
          size="default"
          onClick={() => {
            if (
              confirm(
                "Are you sure you want to delete all local conlang data? This cannot be undone."
              )
            ) {
              handleClearData("all");
            }
          }}
          className="text-red hover:bg-red/10 justify-center"
        >
          <Trash2 className="h-3.5 w-3.5" /> Clear all data
        </Button>
      </div>
    </Card>
  );
}
