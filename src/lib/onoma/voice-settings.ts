// The user's own voice settings, kept in this browser. Every setting is listed once here: its
// localStorage key, its field name in backup files (see ConlangDataManagerPanel) and its default.
// Playback reads the same keys directly (./browser-speech, ~/hooks/useWikiNarrator).

export type VoiceSettings = {
  voice: string;
  speed: number;
  forceNative: boolean;
  volume: number;
  pitch: number;
  anglicize: boolean;
  phonemePrefix: string;
  stripStress: boolean;
  model: string;
  prosody: string;
  blendActive: boolean;
  blendPrimary: string;
  blendSecondary: string;
  /** Voice id per naming culture. */
  voiceMap: Record<string, string>;
  /** Species preset, or "custom" once any setting is changed by hand. */
  preset: string;
};

type Field = keyof VoiceSettings;
type Value = VoiceSettings[Field];

export const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
  voice: "",
  speed: 1,
  forceNative: false,
  volume: 1,
  pitch: 1,
  anglicize: true,
  phonemePrefix: "",
  stripStress: false,
  model: "",
  prosody: "neutral",
  blendActive: false,
  blendPrimary: "af_heart",
  blendSecondary: "am_michael",
  voiceMap: {},
  preset: "custom",
};

/** Saved settings and backup files use these names: don't rename them. */
const STORED: Record<Field, [storageKey: string, backupField: string]> = {
  voice: ["onoma-personal-voice", "personalVoice"],
  speed: ["onoma-personal-speed", "personalSpeed"],
  forceNative: ["onoma-personal-force-native", "personalForceNative"],
  volume: ["onoma-personal-volume", "personalVolume"],
  pitch: ["onoma-personal-pitch", "personalPitch"],
  anglicize: ["onoma-personal-anglicize", "personalAnglicize"],
  phonemePrefix: ["onoma-personal-phoneme-prefix", "personalPhonemePrefix"],
  stripStress: ["onoma-personal-strip-stress", "personalStripStress"],
  model: ["onoma-personal-model", "personalModel"],
  prosody: ["onoma-personal-prosody", "personalProsody"],
  blendActive: ["onoma-personal-voice-blend-active", "voiceBlendActive"],
  blendPrimary: ["onoma-personal-voice-blend-primary", "voiceBlendPrimary"],
  blendSecondary: ["onoma-personal-voice-blend-secondary", "voiceBlendSecondary"],
  voiceMap: ["onoma-personal-voice-map", "personalVoiceMap"],
  preset: ["onoma-personal-preset", "personalPreset"],
};

const FIELDS = Object.keys(STORED) as Field[];

function parseVoiceMap(raw: string): Record<string, string> {
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

/** Reads stored text as the type of the setting's default. */
function parse(field: Field, raw: string): Value {
  const fallback = DEFAULT_VOICE_SETTINGS[field];
  if (typeof fallback === "number") return Number(raw);
  // A setting that is on by default stays on unless it was explicitly turned off.
  if (typeof fallback === "boolean") return fallback ? raw !== "false" : raw === "true";
  return typeof fallback === "string" ? raw : parseVoiceMap(raw);
}

export function loadVoiceSettings(): VoiceSettings {
  // The schwa prefix is no longer offered (Kokoro voiced a vowel before every name): forget it.
  const [prefixKey] = STORED.phonemePrefix;
  if (localStorage.getItem(prefixKey) === "ə") localStorage.removeItem(prefixKey);

  return Object.fromEntries(
    FIELDS.map((field) => {
      const raw = localStorage.getItem(STORED[field][0]);
      return [field, raw ? parse(field, raw) : DEFAULT_VOICE_SETTINGS[field]];
    })
  ) as VoiceSettings;
}

export function saveVoiceSettings(changes: Partial<VoiceSettings>): void {
  for (const field of FIELDS) {
    const value = changes[field];
    if (value === undefined) continue;
    localStorage.setItem(
      STORED[field][0],
      typeof value === "object" ? JSON.stringify(value) : String(value)
    );
  }
}

export function clearVoiceSettings(): void {
  for (const field of FIELDS) localStorage.removeItem(STORED[field][0]);
}

/** The settings as they appear in a backup file: the stored text, blank when never set. */
export function backupVoiceSettings(): Record<string, string> {
  return Object.fromEntries(
    FIELDS.map((field) => [STORED[field][1], localStorage.getItem(STORED[field][0]) || ""])
  );
}

/** Stores the settings found in a backup file and returns them. */
export function restoreVoiceSettings(
  backup: Record<string, string | number | boolean | undefined>
): Partial<VoiceSettings> {
  const restored: Partial<Record<Field, Value>> = {};
  for (const field of FIELDS) {
    const [storageKey, backupField] = STORED[field];
    const value = backup[backupField];
    if (value === undefined) continue;
    localStorage.setItem(storageKey, String(value));
    restored[field] = parse(field, String(value));
  }
  return restored as Partial<VoiceSettings>;
}
