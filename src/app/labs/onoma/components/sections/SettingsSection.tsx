"use client";

// Onoma Lab — User Voice Settings, Interactive Sandbox, & Local Browser Data Manager

import React, { useState, useEffect } from "react";
import { api } from "~/trpc/react";
import { useHydrated } from "~/hooks/useHydrated";
import { useNotify } from "~/hooks/useNotify";
import {
  VoicePreferencesPanel,
  VOICE_LABELS,
  SPECIES_PRESETS,
} from "./settings/VoicePreferencesPanel";
import { VoiceSandboxPanel } from "./settings/VoiceSandboxPanel";
import { ConlangDataManagerPanel } from "./settings/ConlangDataManagerPanel";
import {
  clearVoiceSettings,
  DEFAULT_VOICE_SETTINGS,
  loadVoiceSettings,
  saveVoiceSettings,
  type VoiceSettings,
} from "~/lib/onoma/voice-settings";

function SettingsSection() {
  const notify = useNotify();

  // Load public speech config (including Kokoro settings)
  const { data: speechConfig } = api.onoma.getSpeechConfig.useQuery(undefined, {
    staleTime: 600000,
  });

  // Voice catalog — loaded from Kokoro server or fallback list
  const { data: voicesData } = api.onoma.getKokoroVoices.useQuery(undefined, {
    staleTime: 600000,
  });
  const voiceOptions = voicesData?.voices ?? Object.keys(VOICE_LABELS);

  const mounted = useHydrated();
  const [settings, setSettings] = useState(DEFAULT_VOICE_SETTINGS);

  useEffect(() => setSettings(loadVoiceSettings()), []);

  const save = (changes: Partial<VoiceSettings>) => {
    saveVoiceSettings(changes);
    setSettings((current) => ({ ...current, ...changes }));
  };

  // Any setting changed by hand leaves the species preset.
  const handleUpdate = (changes: Partial<VoiceSettings>) => save({ ...changes, preset: "custom" });

  const handleSaveMainControls = (changes: Pick<Partial<VoiceSettings>, "voice" | "speed">) => {
    handleUpdate({ voice: settings.voice, speed: settings.speed, ...changes });
    notify.success("Voice preferences updated successfully.");
  };

  const handleUpdateCultureMap = (culture: string, voiceId: string) => {
    const voiceMap = { ...settings.voiceMap, [culture]: voiceId };
    if (!voiceId) delete voiceMap[culture];
    save({ voiceMap });
  };

  const handleApplyPreset = (preset: string) => {
    const presetSettings = SPECIES_PRESETS[preset];
    if (presetSettings) {
      save({ ...presetSettings, preset });
      notify.success("Voice preferences updated successfully.");
      notify.success(`Applied ${preset.charAt(0).toUpperCase() + preset.slice(1)} voice preset.`);
    } else {
      save({ phonemePrefix: "", preset });
    }
  };

  const handleResetPreferences = () => {
    clearVoiceSettings();
    setSettings(DEFAULT_VOICE_SETTINGS);
    notify.success("Voice preferences reset to system defaults.");
  };

  if (!mounted) return null;

  return (
    <div className="space-y-6">
      <div className="grid gap-6 md:grid-cols-2">
        {/* Left Column: Preferences Card */}
        <VoicePreferencesPanel
          voiceOptions={voiceOptions}
          settings={settings}
          onSaveMainControls={handleSaveMainControls}
          onUpdate={handleUpdate}
          onUpdateCultureMap={handleUpdateCultureMap}
          onApplyPreset={handleApplyPreset}
          onResetPreferences={handleResetPreferences}
        />

        {/* Right Column: Voice Sandbox Card */}
        <VoiceSandboxPanel voiceOptions={voiceOptions} speechConfig={speechConfig} />
      </div>

      <ConlangDataManagerPanel
        onVoiceSettingsRestored={(restored) =>
          setSettings((current) => ({ ...current, ...restored }))
        }
      />
    </div>
  );
}

export default SettingsSection;
