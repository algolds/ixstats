import type { ReactNode } from "react";
import { cn } from "~/lib/utils/cn";

/** One line of text, cut with an ellipsis when it does not fit. */
export function PreText({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span className={cn("inline-block max-w-full truncate text-inherit", className)}>
      {children}
    </span>
  );
}
