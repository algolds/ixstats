/**
 * pg-taxonomy.ts — ixwiki backlinks and category membership.
 *
 * Split out of pg-reader.ts (which re-exports it); ixwiki reads from PostgreSQL.
 */

import { db } from "~/server/db";
import { LinkGraphService } from "~/lib/wiki-os/core";
import { toArticleSlug } from "~/lib/wiki-os/core/domain-types";

export async function ixwikiGetBacklinks(
  title: string,
  limit: number = 50,
  _offset?: number
): Promise<
  Array<{
    page_title: string;
    page_namespace: number;
    page_is_redirect: number;
    page_len: number;
    page_latest: number;
  }>
> {
  try {
    const backlinks = await LinkGraphService.getBacklinks(title, "ixwiki", limit);
    return backlinks.map((l) => ({
      page_title: l.title,
      page_namespace: 0,
      page_is_redirect: 0,
      page_len: 0,
      page_latest: 0,
    }));
  } catch {
    return [];
  }
}

export async function ixwikiGetParentCategories(title: string): Promise<string[]> {
  try {
    const members: any[] = await (db as any).wikiCategoryMember.findMany({
      where: {
        article: {
          source: "ixwiki",
          OR: [{ title }, { slug: toArticleSlug(title) }],
        },
      },
      include: {
        category: { select: { name: true } },
      },
    });
    return members.map((m) => m.category?.name).filter(Boolean);
  } catch {
    return [];
  }
}
