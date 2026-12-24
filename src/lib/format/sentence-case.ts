/** "EARN_BONUS" or "bonus:spring_event" to "Earn bonus" / "Bonus spring event". */
export function sentenceCase(raw: string): string {
  const plain = raw.replace(/[_:]+/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
  return plain.charAt(0).toUpperCase() + plain.slice(1);
}

const WORDS = /[\p{L}\p{M}'’-]+/gu;

/**
 * `sentenceCase`, but a word stays capitalised as in the nation's own name: for Caphiria, "Imperium of Caphiria" stays
 * as it is.
 */
export function sentenceCaseFor(raw: string, nationName: string): string {
  const own = new Map(
    (nationName.match(WORDS) ?? [])
      .filter((word) => /^\p{Lu}/u.test(word))
      .map((word) => [word.toLowerCase(), word])
  );
  return sentenceCase(raw).replace(WORDS, (word) => own.get(word.toLowerCase()) ?? word);
}
