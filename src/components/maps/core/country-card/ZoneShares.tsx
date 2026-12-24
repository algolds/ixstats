export interface ZoneShare {
  label: string;
  percentArea: number;
  color: string;
  /** What the zone spans, such as its heights. */
  detail?: string;
}

/** How a nation's land divides into zones: one bar, then each zone with its share. */
export function ZoneShares({ zones }: { zones: ZoneShare[] }) {
  return (
    <div className="space-y-2">
      <div aria-hidden className="flex h-3 overflow-hidden rounded-full">
        {zones.map(({ label, percentArea, color }) => (
          <div
            key={label}
            className="min-w-0.5"
            style={{ width: `${percentArea}%`, backgroundColor: color }}
          />
        ))}
      </div>
      <ul className="space-y-1">
        {zones.map(({ label, percentArea, color, detail }) => (
          <li key={label} className="text-callout text-label flex items-center gap-2">
            <span
              aria-hidden
              className="size-2.5 shrink-0 rounded-xs"
              style={{ backgroundColor: color }}
            />
            <span className="min-w-0 flex-1">{label}</span>
            {detail && <span className="text-label-secondary tabular-nums">{detail}</span>}
            {/* The share is rounded to a tenth, so 0 is a sliver, not nothing */}
            <span className="tabular-nums">{percentArea > 0 ? percentArea : "<0.1"}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
