// Centralized IPA phonetic constants, vowel matrices, consonant inventories, and phonotactic rules

import { words } from "./compact-tables";

export const IPA_VOWELS = words("i ɪ e ɛ æ a ɑ ɒ ɔ o ʊ u ʌ ə ø y œ ɨ ʉ ɯ");

export const IPA_VOWEL_SET: ReadonlySet<string> = new Set(IPA_VOWELS);

/**
 * Returns true if character is a standard Latin or IPA vowel.
 */
export function isVowel(c: string): boolean {
  if (!c) return false;
  const cl = c.toLowerCase();
  return "aeiouyäëöüáéíóúàèìòùâêîôûãẽĩõũøæå".includes(cl) || IPA_VOWEL_SET.has(cl);
}

export const IPA_CONSONANTS = words(
  "p b t d k ɡ f v θ ð s z ʃ ʒ h x ɣ ɬ ɮ m n ŋ l ɹ j w r ɾ tʃ dʒ ts"
);

export const IPA_DIPHTHONGS = words("aɪ eɪ aʊ ɔɪ oʊ əʊ iː uː ɑː ɔː ɜː əː ː");

export const STANDARD_CULTURES = words(`
  latin germanic celtic slavic arabic persian turkic indic east-asian austronesian african uralic
  constructed
`);
