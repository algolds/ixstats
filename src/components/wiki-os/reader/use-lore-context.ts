"use client";
// The reader's lore context for a page: its why-chain and canon tier. IxWiki pages only.

import { parseWikiSource } from "~/lib/wiki-os/config";
import { api } from "~/trpc/react";

/** The lore context of an IxWiki page; a sister wiki's page is never asked about (data stays undefined). */
export function useLoreContext(title: string, source?: string | null) {
  return api.wikios.loreContext.useQuery(
    { title: title.replace(/_/g, " ") },
    { enabled: parseWikiSource(source) === "ixwiki", staleTime: 300_000 }
  );
}
