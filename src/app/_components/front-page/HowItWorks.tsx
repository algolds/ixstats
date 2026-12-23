import Link from "next/link";
import { Card } from "~/components/ui/card";

const STEPS = [
  {
    href: "/realms",
    title: "Pick a realm",
    text: "Each realm is a shared world with its own map, history and members.",
  },
  {
    href: "/builder",
    title: "Build a country",
    text: "Choose its land, government and economy, or import one from a wiki.",
  },
  {
    href: "/wiki",
    title: "Shape its story",
    text: "Write its history, deal with other nations and run it as time passes.",
  },
] as const;

/** What a new visitor does here, in three steps. */
export function HowItWorks() {
  return (
    <Card>
      <h2 className="sr-only">How it works</h2>
      <ol className="divide-separator grid divide-y md:grid-cols-3 md:divide-x md:divide-y-0">
        {STEPS.map(({ href, title, text }, i) => (
          <li key={href} className="flex">
            <Link
              href={href}
              className="group focus-visible:outline-tint rounded-row flex min-w-0 flex-1 items-start gap-3 p-4 focus-visible:outline-2 focus-visible:-outline-offset-2 md:p-5"
            >
              <span
                aria-hidden
                className="facet-recess text-label text-subhead grid size-8 shrink-0 place-items-center rounded-full font-medium tabular-nums"
              >
                {i + 1}
              </span>
              <span className="min-w-0">
                <span className="text-headline text-label block group-hover:underline">
                  {title}
                </span>
                <span className="text-callout text-label-secondary mt-0.5 block text-pretty">
                  {text}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ol>
    </Card>
  );
}
