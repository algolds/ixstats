import type React from "react";

/** What an outline row stands for on the map: a nation (realm level) or a feature (inside a nation). */
export type OutlineHoverTarget =
  { kind: "nation"; featureId: string } | { kind: "feature"; featureId: string };
export type OutlineHover = (target: OutlineHoverTarget | null) => void;

/**
 * A row's DOM id. FacetRow forwards `id` but not data attributes, so the id carries the target: the outline reads
 * hover and scroll targets back from it.
 */
export function outlineRowId(target: OutlineHoverTarget): string {
  return `outline-${target.kind}-${target.featureId}`;
}

const ROW_ID = /^outline-(nation|feature)-(.+)$/;

function rowTarget(node: EventTarget | null): OutlineHoverTarget | null {
  if (!(node instanceof Element)) return null;
  const row = node.closest<HTMLElement>('[data-slot="facet-row"]');
  const match = row?.id.match(ROW_ID);
  if (!match) return null;
  return { kind: match[1] === "nation" ? "nation" : "feature", featureId: match[2]! };
}

const isInRow = (node: EventTarget | null) =>
  node instanceof Element && !!node.closest('[data-slot="facet-row"]');

/**
 * Pointer and keyboard handlers for an outline list, set on its root: one delegated handler reports the row under
 * the pointer or focus, and null when it leaves every row.
 */
export function outlineHoverHandlers(onHover?: OutlineHover): React.HTMLAttributes<HTMLDivElement> {
  if (!onHover) return {};
  return {
    onPointerOver: (e: React.SyntheticEvent) => onHover(rowTarget(e.target)),
    onPointerOut: (e: React.SyntheticEvent) => {
      const next = (e as React.PointerEvent).relatedTarget;
      if (!isInRow(next)) onHover(null);
    },
    onFocus: (e: React.SyntheticEvent) => onHover(rowTarget(e.target)),
    onBlur: (e: React.SyntheticEvent) => {
      const next = (e as React.FocusEvent).relatedTarget;
      if (!isInRow(next)) onHover(null);
    },
  };
}
