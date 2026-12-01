/** Shape drafts: what one changes, in words, and whether leaving now would lose work. Pure. */

/** "Caphiria + Urcea · 2 shapes changed"; more than two neighbours are counted, not named. */
export function draftSummary(name: string, neighbourNames: readonly string[]): string {
  const count = neighbourNames.length + 1;
  const who =
    neighbourNames.length === 0
      ? name
      : neighbourNames.length <= 1
        ? `${name} + ${neighbourNames.join(" + ")}`
        : `${name} + ${neighbourNames.length} neighbours`;
  return `${who} · ${count} ${count === 1 ? "shape" : "shapes"} changed`;
}

export interface ShapeWork {
  /** A nation's border draft has changes */
  shapeDirty: boolean;
  /** A region reshape has moves not saved yet */
  reshapeDirty: boolean;
}

export const hasUnsavedShapeWork = (w: ShapeWork) => w.shapeDirty || w.reshapeDirty;
