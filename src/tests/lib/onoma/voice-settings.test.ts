/** @jest-environment jsdom */
import {
  backupVoiceSettings,
  clearVoiceSettings,
  DEFAULT_VOICE_SETTINGS,
  loadVoiceSettings,
  restoreVoiceSettings,
  saveVoiceSettings,
} from "~/lib/onoma/voice-settings";

beforeEach(() => localStorage.clear());

describe("Onoma voice settings", () => {
  it("falls back to the defaults for settings that are missing, blank or broken", () => {
    localStorage.setItem("onoma-personal-speed", "");
    localStorage.setItem("onoma-personal-voice-map", "{broken");
    expect(loadVoiceSettings()).toEqual(DEFAULT_VOICE_SETTINGS);
  });

  it("reads what earlier versions stored", () => {
    localStorage.setItem("onoma-personal-voice", "bm_george");
    localStorage.setItem("onoma-personal-speed", "0.82");
    localStorage.setItem("onoma-personal-anglicize", "false");
    localStorage.setItem("onoma-personal-voice-blend-active", "true");
    localStorage.setItem("onoma-personal-voice-map", '{"latin":"am_adam"}');
    localStorage.setItem("onoma-personal-preset", "dwarven");
    expect(loadVoiceSettings()).toEqual({
      ...DEFAULT_VOICE_SETTINGS,
      voice: "bm_george",
      speed: 0.82,
      anglicize: false,
      blendActive: true,
      voiceMap: { latin: "am_adam" },
      preset: "dwarven",
    });
  });

  it("keeps anglicizing on unless it was turned off, and forgets the old schwa prefix", () => {
    localStorage.setItem("onoma-personal-anglicize", "yes");
    localStorage.setItem("onoma-personal-phoneme-prefix", "ə");
    expect(loadVoiceSettings()).toMatchObject({ anglicize: true, phonemePrefix: "" });
    expect(localStorage.getItem("onoma-personal-phoneme-prefix")).toBeNull();
  });

  it("round-trips every setting through storage and a backup file", () => {
    const changed = {
      voice: "bf_emma",
      speed: 0.9,
      forceNative: true,
      volume: 0,
      pitch: 1.2,
      anglicize: false,
      phonemePrefix: ".",
      stripStress: true,
      model: "model_q8f16",
      prosody: "mysterious",
      blendActive: true,
      blendPrimary: "af_bella",
      blendSecondary: "am_adam",
      voiceMap: { celtic: "af_heart" },
      preset: "celestial",
    };
    saveVoiceSettings(changed);
    expect(loadVoiceSettings()).toEqual(changed);

    const backup = backupVoiceSettings();
    clearVoiceSettings();
    expect(localStorage).toHaveLength(0);
    expect(restoreVoiceSettings(backup)).toEqual(changed);
    expect(loadVoiceSettings()).toEqual(changed);
  });

  it("restores only the settings a backup names", () => {
    saveVoiceSettings({ voice: "am_adam", pitch: 0.8 });
    expect(restoreVoiceSettings({ personalVoice: "bm_lewis", exportedAt: "2026-01-01" })).toEqual({
      voice: "bm_lewis",
    });
    expect(loadVoiceSettings()).toMatchObject({ voice: "bm_lewis", pitch: 0.8 });
  });

  it("writes the backup field names existing files use, blank when unset", () => {
    expect(Object.entries(backupVoiceSettings())).toEqual(
      [
        "personalVoice",
        "personalSpeed",
        "personalForceNative",
        "personalVolume",
        "personalPitch",
        "personalAnglicize",
        "personalPhonemePrefix",
        "personalStripStress",
        "personalModel",
        "personalProsody",
        "voiceBlendActive",
        "voiceBlendPrimary",
        "voiceBlendSecondary",
        "personalVoiceMap",
        "personalPreset",
      ].map((field) => [field, ""])
    );
  });
});
