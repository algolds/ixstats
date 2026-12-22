// The sound and word tables of this folder are written as plain text and parsed here. Order matters
// in all of them: rules apply first match first, and seeded world generation depends on word order.

/** Whitespace-separated tokens. */
export function words(text: string): string[] {
  return text.trim().split(/\s+/);
}

/**
 * "from>to" pairs separated by a comma and whitespace. Either side may contain spaces; an empty
 * "to" makes the source silent.
 */
export function pairs(text: string): [string, string][] {
  return text
    .trim()
    .split(/,\s+/)
    .map((pair) => {
      const [from = "", to = ""] = pair.split(">");
      return [from, to];
    });
}
