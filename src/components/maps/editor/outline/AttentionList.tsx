"use client";

import { WarningTriangle } from "iconoir-react";
import { Badge } from "~/components/ui/badge";
import { FacetListSection, FacetRow } from "~/components/ui/facet-list";
import type { AttentionItem } from "~/lib/maps/editor/attention";

interface AttentionListProps {
  items: readonly AttentionItem[];
  onSelect: (item: AttentionItem) => void;
  /** Items with no map subject (a nation without a shape) explain what to do instead of selecting */
  canSelect: (item: AttentionItem) => boolean;
  footer?: React.ReactNode;
}

const HINTS: Partial<Record<AttentionItem["kind"], string>> = {
  "shapeless-nation": "Select an unclaimed shape and set its nation",
};

/** The "Needs attention" group; renders nothing when there is nothing to look at and no footer. */
export function AttentionList({ items, onSelect, canSelect, footer }: AttentionListProps) {
  if (items.length === 0 && !footer) return null;
  // The footer holds buttons: it sits after the section, since FacetListSection's footer is a <p>
  return (
    <div>
      <FacetListSection
        variant="plain"
        header={
          <span className="flex items-center gap-2">
            Needs attention
            {items.length > 0 && <Badge variant="warning">{items.length}</Badge>}
          </span>
        }
      >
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
      {footer && <div className="px-4 pt-2">{footer}</div>}
    </div>
  );
}
