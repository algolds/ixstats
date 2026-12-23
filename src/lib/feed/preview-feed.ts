/** The most a preview takes from each source, so wiki edits lead without crowding out the rest. */
const SOURCE_CAPS: Partial<Record<string, number>> = { wiki: 4, forum: 1, thinkpages: 1 };

/**
 * A short, varied pick of a newest-first feed for the signed-out front page: mostly wiki articles
 * and events between nations, with a taste of the forum and ThinkPages. The caps give way when
 * there is not enough else to fill `count`. The feed's order is kept.
 */
export function previewFeed<T extends { source?: string }>(
  items: readonly T[],
  count: number
): T[] {
  const taken = new Map<string, number>();
  const withinCaps = items.filter(({ source = "activity" }) => {
    const n = (taken.get(source) ?? 0) + 1;
    taken.set(source, n);
    return n <= (SOURCE_CAPS[source] ?? count);
  });
  const picked = new Set(withinCaps.slice(0, count));
  for (const item of items) {
    if (picked.size >= count) break;
    picked.add(item);
  }
  return items.filter((item) => picked.has(item));
}
