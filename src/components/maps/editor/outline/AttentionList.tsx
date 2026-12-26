"use client";

import { WarningTriangle } from "iconoir-react";
import { Badge } from "~/components/ui/badge";
import { FacetListSection, FacetRow } from "~/components/ui/facet-list";
import { attentionGroups, type AttentionItem } from "~/lib/maps/editor/attention";
import { OutlineSection } from "./OutlineSection";

interface AttentionListProps {
  items: readonly AttentionItem[];
  onSelect: (item: AttentionItem) => void;
  /** Items with no map subject (a nation without a shape) can't be selected */
  canSelect: (item: AttentionItem) => boolean;
  footer?: React.ReactNode;
}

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
      {attentionGroups(items).map((group) => (
        <FacetListSection
          key={group.header ?? ""}
          variant="plain"
          header={group.header && <span className="block px-4 pt-3">{group.header}</span>}
          aria-label="Needs attention"
        >
          {group.items.map((item) => (
            <FacetRow
              key={item.id}
              leading={<WarningTriangle className="text-warning h-4 w-4" aria-hidden />}
              title={item.label}
              onClick={canSelect(item) ? () => onSelect(item) : undefined}
              disabled={!canSelect(item)}
            />
          ))}
        </FacetListSection>
      ))}
      {footer && <div className="px-4 pt-2">{footer}</div>}
    </OutlineSection>
  );
}
