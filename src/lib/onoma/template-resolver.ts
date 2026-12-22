// Shared template pattern tag resolver and randomized element selectors for Onoma generators

import { MarkovChain } from "./markov-chain";

export function pickRandom<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

/**
 * Resolves a template pattern string like "<group> of the <description> <entity>"
 * by matching `<tag>` tokens against lists in `dataMap`.
 */
export function resolvePatternTemplate(
  pattern: string,
  dataMap: Record<string, string[]>,
  options?: { capitalize?: boolean }
): string {
  const shouldCapitalize = options?.capitalize ?? true;

  const result = pattern.replace(/<([\w\W]*?)>/g, (match) => {
    const key = match.replace(/<|>/g, "");
    const list = dataMap[key];
    if (!list || list.length === 0) return "";

    const selected = pickRandom(list);
    if (!selected) return "";
    return shouldCapitalize ? MarkovChain.capitalize(selected) : selected;
  });

  return result.replace(/\s+/g, " ").trim();
}
