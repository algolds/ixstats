import type { ReactNode } from "react";
import { Button } from "~/components/ui/button";

/** A titled part of a card page. */
export function CardSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-headline text-label">{title}</h3>
      {children}
    </section>
  );
}

/** Labelled figures, one a line. A null value reads "Not set". */
export function Facts({ rows }: { rows: { label: string; value: ReactNode }[] }) {
  return (
    <dl className="divide-separator divide-y">
      {rows.map(({ label, value }) => (
        <div key={label} className="text-body flex items-center justify-between gap-3 py-2">
          <dt className="text-label-secondary">{label}</dt>
          <dd className="text-label min-w-0 text-right tabular-nums">
            {value ?? <span className="text-label-secondary">Not set</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** A place as a fact's value; choosing it shows it on the map. */
export function PlaceChip({ name, onChoose }: { name: string; onChoose: () => void }) {
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      title={`Show ${name} on the map`}
      className="rounded-full"
      onClick={onChoose}
    >
      {name}
    </Button>
  );
}
