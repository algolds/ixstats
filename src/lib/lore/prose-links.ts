/**
 * prose-links.ts: which links a page writes itself.
 *
 * A render reports every link on the page, including the ones navboxes and other templates add. Why-chains follow
 * only the links the page's own wikitext contains, so the render marks those (`wiki_links.isProse`).
 */
import { linkTargets } from "~/lib/wiki-os/api-compat/scan";
import { canonicalizeTitle } from "~/lib/wiki-os/core/title";

/** Distinct link targets read from one page; far above any real article. */
const MAX_PROSE_TARGETS = 5_000;

/** The canonical titles `wikitext` links to in its own text (a fragment or a label is not part of the title). */
export function proseTargets(wikitext: string, source: string): Set<string> {
  const titles = new Set<string>();
  for (const target of linkTargets(wikitext, MAX_PROSE_TARGETS)) {
    const canon = canonicalizeTitle(target, { source });
    if (canon) titles.add(canon.title);
  }
  return titles;
}
