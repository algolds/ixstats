"use client";
// One quiet line under an article's title: the path from a nation's main page to this page, each step a link.

import Link from "next/link";
import { readerLinkPath } from "~/lib/wiki-os/wiki-link-target";
import { useLoreContext } from "./use-lore-context";

const LINE = "text-label-secondary text-footnote";

/** The steps of a why-chain as links joined by "›". */
export function ChainLinks({ chain }: { chain: { title: string }[] }) {
  return (
    <nav aria-label="Path from a nation's main page" className={LINE}>
      <ol className="m-0 flex list-none flex-wrap items-center gap-x-1.5 p-0">
        {chain.map((step, index) => {
          const href = readerLinkPath(step.title, "ixwiki");
          const name = step.title.replace(/_/g, " ");
          return (
            <li key={step.title} className="flex items-center gap-x-1.5">
              {index > 0 && <span aria-hidden="true">›</span>}
              {href ? (
                <Link href={href} className="hover:text-label underline-offset-2 hover:underline">
                  {name}
                </Link>
              ) : (
                <span>{name}</span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/**
 * Nothing for a hub, a sister wiki or while loading. A page that exists but sits on no chain says so plainly;
 * a page the lore index could not read (no article id) says nothing rather than a false notice.
 */
export function WhyChainLine({ title, source }: { title: string; source?: string | null }) {
  const { data } = useLoreContext(title, source);
  if (!data || data.isHub) return null;
  if (data.chain) return <ChainLinks chain={data.chain} />;
  if (data.articleId === null) return null;
  return <p className={`m-0 ${LINE}`}>Not yet connected to a nation&apos;s main page</p>;
}
