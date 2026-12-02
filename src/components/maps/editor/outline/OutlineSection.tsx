"use client";

import type React from "react";
import { useState } from "react";
import { NavArrowDown } from "iconoir-react";
import { Button } from "~/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "~/components/ui/collapsible";
import { readFolded, writeFolded } from "~/lib/maps/editor/outline-prefs";
import { cn } from "~/lib/utils/cn";

interface OutlineSectionProps {
  /** Fold key, remembered per browser */
  id: string;
  title: string;
  count?: number;
  badge?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}

/** A foldable outline group: a header button with its title and count, then its contents. Open unless folded. */
export function OutlineSection({
  id,
  title,
  count,
  badge,
  className,
  children,
}: OutlineSectionProps) {
  const [open, setOpen] = useState(() => !readFolded().has(id));
  const onOpenChange = (next: boolean) => {
    setOpen(next);
    const folded = readFolded();
    if (next) folded.delete(id);
    else folded.add(id);
    writeFolded(folded);
  };
  return (
    <Collapsible open={open} onOpenChange={onOpenChange} className={className}>
      <CollapsibleTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="group text-subhead text-label-secondary w-full justify-between rounded-none px-4"
        >
          <span className="flex min-w-0 items-center gap-2">
            {count === undefined ? title : `${title} · ${count}`}
            {badge}
          </span>
          <NavArrowDown
            aria-hidden
            className={cn(
              "h-4 w-4 shrink-0 transition-transform",
              "group-data-[state=closed]:-rotate-90"
            )}
          />
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent>{children}</CollapsibleContent>
    </Collapsible>
  );
}
