import { type AchievementItem } from "./constants";
const ROMAN_NUMERALS = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII"] as const;

export function toRomanNumeral(index: number): string {
  return ROMAN_NUMERALS[index] ?? String(index + 1);
}

export function isSecretLockedLevel(level: AchievementItem): boolean {
  return (level.key.startsWith("vid-") || level.key.startsWith("meme-")) && !level.isUnlocked;
}

export function resolveAchievementCopy(
  level: AchievementItem,
  isSecret: boolean,
  isRevealed: boolean
): { title: string; description: string } {
  if (isSecret && !isRevealed) {
    return {
      title: "Hidden achievement",
      description: "Hidden achievement · Earn to reveal",
    };
  }
  return {
    title: level.title,
    description: level.description,
  };
}
