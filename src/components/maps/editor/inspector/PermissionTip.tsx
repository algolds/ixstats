import type { ReactNode } from "react";
import { Tooltip } from "~/components/ui/tooltip";
import { cn } from "~/lib/utils/cn";

export const NEEDS_COASTLINE = "Needs coastline permission";
export const NEEDS_APPROVAL = "Needs approval permission";

/** Says why a disabled control is off: the control takes no pointer events itself, so the tooltip hangs on a wrapper. */
export function PermissionTip({
  reason,
  className,
  children,
}: {
  /** Absent while the control is allowed: it is then rendered bare */
  reason: string | false;
  className?: string;
  children: ReactNode;
}) {
  if (!reason) return children;
  return (
    <Tooltip content={reason}>
      <div className={cn("flex", className)}>{children}</div>
    </Tooltip>
  );
}
