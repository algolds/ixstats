import type { ReactNode } from "react";
import { Card } from "~/components/ui/card";
import { cn } from "~/lib/utils/cn";

/** A row of headline numbers: `[label, value, value colour class]`; `className` sets other column counts than four. */
export function StatTiles({
  stats,
  className,
}: {
  stats: ReadonlyArray<readonly [label: string, value: ReactNode, tone: string]>;
  className?: string;
}) {
  return (
    <div className={cn("grid grid-cols-2 gap-3 sm:grid-cols-4", className)}>
      {stats.map(([label, value, tone]) => (
        <Card key={label} className="p-4">
          <p className="text-label-secondary text-stat-label">{label}</p>
          <p className={`text-title-2 mt-1 tabular-nums ${tone}`}>{value}</p>
        </Card>
      ))}
    </div>
  );
}
