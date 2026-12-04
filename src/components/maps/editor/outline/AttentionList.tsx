"use client";

import { WarningTriangle } from "iconoir-react";
import { Badge } from "~/components/ui/badge";
import { FacetListSection, FacetRow } from "~/components/ui/facet-list";
import type { AttentionItem } from "~/lib/maps/editor/attention";
import { OutlineSection } from "./OutlineSection";

interface AttentionListProps {
  items: readonly AttentionItem[];
  onSelect: (item: AttentionItem) => void;
  /** Items with no map subject (a nation without a shape) explain what to do instead of selecting */
  canSelect: (item: AttentionItem) => boolean;
  footer?: React.ReactNode;
}

const HINTS: Partial<Record<AttentionItem["kind"], string>> = {
  "shapeless-nation": "Select an unclaimed shape and set its nation",
  "place-in-ocean": "Move onto land or remove",
};

/** The "Needs attention" group; renders nothing when there is nothing to look at and no footer. */
export function AttentionList({ items, onSelect, canSelect, footer }: AttentionListProps) {
  if (items.length === 0 && !footer) return null;
  // The footer holds buttons: it sits after the list, since FacetListSection's footer is a <p>
  return (
    <OutlineSection
      id="attention"
      title="Needs attention"
      badge={items.length > 0 ? <Badge variant="warning">{items.length}</Badge> : null}
    >
      {items.length > 0 && (
        <FacetListSection variant="plain" aria-label="Needs attention">
          {items.map((item) => (
            <FacetRow
              key={item.id}
              leading={<WarningTriangle className="text-warning h-4 w-4" aria-hidden />}
              title={item.label}
              subtitle={HINTS[item.kind]}
              onClick={canSelect(item) ? () => onSelect(item) : undefined}
              disabled={!canSelect(item)}
            />
          ))}
        </FacetListSection>
      )}
      {footer && <div className="px-4 pt-2">{footer}</div>}
    </OutlineSection>
  );
}
