"use client";

import type { ReactNode } from "react";
import { Xmark } from "iconoir-react";
import { Button } from "~/components/ui/button";

interface InspectorHeaderProps {
  icon?: ReactNode;
  title: string;
  kind?: string;
  badge?: ReactNode;
  onClose?: () => void;
  /** Replaces the icon tile, e.g. a flag */
  art?: ReactNode;
}

/** The one header every inspector shows: what is selected, its kind, and a close control. */
export function InspectorHeader({ icon, title, kind, badge, onClose, art }: InspectorHeaderProps) {
  return (
    <header className="border-separator flex items-center gap-3 border-b p-3">
      {art ??
        (icon && (
          <span className="bg-tint-fill text-tint rounded-control flex h-8 w-8 shrink-0 items-center justify-center">
            {icon}
          </span>
        ))}
      <div className="min-w-0 flex-1">
        <h2 className="text-headline text-label truncate">{title}</h2>
        {(kind || badge) && (
          <div className="text-footnote text-label-secondary flex min-w-0 items-center gap-2">
            {kind && <span className="truncate">{kind}</span>}
            {badge}
          </div>
        )}
      </div>
      {onClose && (
        <Button variant="ghost" size="icon" aria-label="Close" onClick={onClose}>
          <Xmark aria-hidden />
        </Button>
      )}
    </header>
  );
}
