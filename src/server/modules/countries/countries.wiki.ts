/**
 * A country's wiki readers (the `countries.getWiki*` procedures): its intro, sections, section previews, images and
 * rich intro. A country that names its own page (`Country.wikiSource` + `wikiPageTitle`, as realm nations do) is
 * read on that wiki only; a country of another wiki that names no page is read under its name on that wiki; a bare
 * name (no country) is looked up on IxWiki and then on iiwiki. So an Eurth nation never reads IxWiki, even when an
 * IxWiki article has its name.
 */
import type { PrismaClient } from "@prisma/client";
import {
  getArticleIntro,
  getPageImages as wikiBridgePageImages,
} from "~/lib/wiki-os/adapters/mediawiki/bridge";
import { getBatchWikitext } from "~/lib/wiki-os/adapters/mediawiki/bridge/batch-reader";
import { getArticleWikitextShadow } from "~/lib/wiki-os/adapters/mediawiki/article-store";
import { parseRedirect } from "~/lib/wiki-os/core/redirect";
import { cleanWikiMarkup } from "~/lib/wiki-os/transformers/wikitext-parser";
import { matchHeading } from "~/lib/wiki-os/wikitext/line-patterns";
import { parseWikiSource, wikiReaderPath, type WikiSource } from "~/lib/wiki-os/config";

/** Common icon/template image filenames to exclude from media galleries. */
const EXCLUDED_IMAGE_PATTERNS = [
  /^File:Flag.icon/i,
  /^File:Crystal/i,
  /^File:Nuvola/i,
  /^File:Commons-logo/i,
  /^File:Wikisource-logo/i,
  /^File:Wiktionary-logo/i,
  /^File:Symbol /i,
  /^File:Yes ?check/i,
  /^File:X ?mark/i,
  /^File:Increase/i,
  /^File:Decrease/i,
  /^File:Steady/i,
  /^File:Green ?arrow/i,
  /^File:Red ?arrow/i,
  /\.svg$/i,
];

/** Text before the first heading, after dropping a leading infobox template (balanced braces). */
function leadSection(wikitext: string, infoboxPattern: RegExp): string {
  let content = wikitext;
  const infoboxMatch = wikitext.match(infoboxPattern);
  if (infoboxMatch) {
    const startIdx = wikitext.indexOf(infoboxMatch[0]);
    let depth = 0;
    let i = startIdx;
    while (i < wikitext.length - 1) {
      if (wikitext[i] === "{" && wikitext[i + 1] === "{") {
        depth++;
        i += 2;
      } else if (wikitext[i] === "}" && wikitext[i + 1] === "}") {
        depth--;
        i += 2;
        if (depth === 0) break;
      } else {
        i++;
      }
    }
    content = wikitext.substring(i).trim();
  }
  return content.split(/^==/m)[0] || content;
}

/** Strip templates, refs, comments, tables, categories, files and magic words from wikitext. */
function stripCommonWikiMarkup(text: string): string {
  return text
    .replace(/\{\{wp\|[^|}]+\|([^}]+)\}\}/g, "$1")
    .replace(/\{\{wp\|([^}]+)\}\}/g, "$1")
    .replace(/\{\{lang\|[^|]+\|([^}]+)\}\}/g, "$1")
    .replace(/\{\{nowrap\|([^}]+)\}\}/g, "$1")
    .replace(/\{\{convert[^}]*\}\}/gi, "")
    .replace(/\{\{[^}]+\|([^|}]+)\}\}/g, "$1")
    .replace(/\{\{[^}]+\}\}/g, "")
    .replace(/\[\[Template:[^\]]*\]\]/gi, "")
    .replace(/\[\[Category:[^\]]*\]\]/gi, "")
    .replace(/\[\[File:[^\]]*\]\]/gi, "")
    .replace(/\[\[Image:[^\]]*\]\]/gi, "")
    .replace(/\[\[[a-z]{2,3}:[^\]]*\]\]/gi, "")
    .replace(/<ref[^>]*>.*?<\/ref>/gi, "")
    .replace(/<ref[^>]*\/>/gi, "")
    .replace(/<!--.*?-->/gs, "")
    .replace(/\{\|.*?\|\}/gs, "")
    .replace(/__[A-Z_]+__/g, "");
}

/**
 * Extract the first paragraph (intro) from wikitext after the infobox.
 * Returns clean plaintext.
 */
export function extractWikiIntro(wikitext: string): string | null {
  const beforeFirstHeading = leadSection(wikitext, /\{\{\s*[Ii]nfobox\s/);

  // Clean wikitext to plaintext
  const cleaned = stripCommonWikiMarkup(beforeFirstHeading)
    .replace(/\[\[(?:[^|\]]*\|)?([^\]]+)\]\]/g, "$1")
    .replace(/'{2,3}/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/&\w+;/g, " ")
    .replace(/\n+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  // Return first substantial paragraph
  if (cleaned.length > 30) {
    return cleaned.slice(0, 500) + (cleaned.length > 500 ? "..." : "");
  }
  return null;
}

/** The wikis a country's name is looked up on when it names no page of its own, in order. */
const NAME_LOOKUP_WIKIS = ["ixwiki", "iiwiki"] as const;

/** A country's own wiki page: realm nations name theirs (`Country.wikiSource` + `wikiPageTitle`). */
export interface WikiPageRef {
  title: string;
  wiki: WikiSource;
}

/**
 * A country row's own page: the page it names, or its name on its own wiki when that is another wiki (an Eurth
 * nation on iiwiki). Undefined for an IxWiki country that names none (its name is looked up as before).
 */
function ownPage(row: {
  name: string;
  wikiSource: string | null;
  wikiPageTitle: string | null;
}): WikiPageRef | undefined {
  const wiki = parseWikiSource(row.wikiSource);
  const title = row.wikiPageTitle?.trim();
  if (title) return { title, wiki };
  return wiki === "ixwiki" ? undefined : { title: row.name, wiki };
}

/** The wiki pages of the given countries that have one, by country id. */
export async function countryWikiPages(
  db: Pick<PrismaClient, "country">,
  countryIds: string[]
): Promise<Map<string, WikiPageRef>> {
  if (countryIds.length === 0) return new Map();
  const rows = await db.country.findMany({
    where: { id: { in: countryIds } },
    select: { id: true, name: true, wikiSource: true, wikiPageTitle: true },
  });
  return new Map(
    rows.flatMap((row): Array<[string, WikiPageRef]> => {
      const page = ownPage(row);
      return page ? [[row.id, page]] : [];
    })
  );
}

/** The page of one country, when `countryId` names a country that has one. */
export async function countryWikiPage(
  db: Pick<PrismaClient, "country">,
  countryId: string | undefined
): Promise<WikiPageRef | undefined> {
  if (!countryId) return undefined;
  return (await countryWikiPages(db, [countryId])).get(countryId);
}

/** The pages read for `name`: the country's own page, or the name on each lookup wiki in order. */
function pageCandidates(name: string, page: WikiPageRef | undefined): WikiPageRef[] {
  return page ? [page] : NAME_LOOKUP_WIKIS.map((wiki) => ({ title: name, wiki }));
}

/**
 * The first candidate page `read` finds something on, with that page. Null means every wiki answered that it has
 * nothing. When one could not answer and no other has the page, its failure (the last one) is thrown.
 */
async function firstFound<T>(
  candidates: WikiPageRef[],
  what: string,
  read: (page: WikiPageRef) => Promise<T | null>
): Promise<{ value: T; page: WikiPageRef } | null> {
  let failure: Error | null = null;
  for (const page of candidates) {
    try {
      const value = await read(page);
      if (value !== null) return { value, page };
    } catch (err) {
      console.error(`[Wiki] Error fetching ${what} for ${page.title} from ${page.wiki}:`, err);
      failure = err instanceof Error ? err : new Error(String(err));
    }
  }
  if (failure) throw failure;
  return null;
}

/** A country's wiki intro (plain text, 400 characters) and the page it came from. */
export async function fetchWikiIntro(
  name: string,
  page: WikiPageRef | undefined
): Promise<{ extract: string; wikiSource: WikiSource; wikiUrl: string } | null> {
  const found = await firstFound(pageCandidates(name, page), "intro", async ({ title, wiki }) => {
    const result = await getArticleIntro(title, wiki);
    return result?.text ? result : null;
  });
  if (!found) return null;
  return {
    extract: found.value.text.substring(0, 400),
    wikiSource: found.page.wiki,
    wikiUrl: wikiReaderPath(found.value.title, found.page.wiki),
  };
}

/** A page's wikitext and the title it was read under, following one redirect to the page it names. */
async function readArticle(
  title: string,
  wiki: WikiSource
): Promise<{ title: string; wikitext: string } | null> {
  const article = await getArticleWikitextShadow(title, wiki);
  const target = parseRedirect(article?.wikitext);
  if (!target) return article ? { title, wikitext: article.wikitext } : null;
  const resolved = await getArticleWikitextShadow(target.title, wiki);
  return resolved ? { title: target.title, wikitext: resolved.wikitext } : null;
}

interface FoundArticle extends WikiPageRef {
  wikitext: string;
}

/**
 * A country's article, which its lead, sections and pictures all come from: once a wiki has the article, no other
 * wiki is asked. Null means there is none; rejects when a wiki could not answer and no other has it (`firstFound`).
 */
async function findArticle(
  name: string,
  page: WikiPageRef | undefined
): Promise<FoundArticle | null> {
  const found = await firstFound(pageCandidates(name, page), "article", ({ title, wiki }) =>
    readArticle(title, wiki)
  );
  return found && { ...found.value, wiki: found.page.wiki };
}

interface WikiSectionEntry {
  level: number;
  line: string;
  number: string;
  anchor: string;
}

/** The article's sections in order, each with its own text (up to the next heading of any level). */
function articleSections(wikitext: string): Array<{ entry: WikiSectionEntry; body: string }> {
  const sections: Array<{ entry: WikiSectionEntry; lines: string[] }> = [];
  for (const line of wikitext.split("\n")) {
    const heading = matchHeading(line, 2, true);
    if (!heading) {
      sections.at(-1)?.lines.push(line);
      continue;
    }
    const entry = {
      level: heading.level,
      line: heading.title,
      number: String(sections.length + 1),
      anchor: heading.title.replace(/\s+/g, "_"),
    };
    sections.push({ entry, lines: [] });
  }
  return sections.map(({ entry, lines }) => ({ entry, body: lines.join("\n") }));
}

/** The table of contents of a country's article: empty when it has no headings, null when there is no article. */
export async function fetchWikiSections(
  name: string,
  page: WikiPageRef | undefined
): Promise<WikiSectionEntry[] | null> {
  const article = await findArticle(name, page);
  return article && articleSections(article.wikitext).map(({ entry }) => entry);
}

/** How many of an article's level-2 sections get a preview. */
const PREVIEWED_SECTIONS = 10;

/** A note above a section's text that points to another article: `cleanWikiMarkup` would keep it. */
const ARTICLE_NOTES = /\{\{\s*(?:main|main article|see also|further)\s*\|[^{}]*\}\}/gi;

/** The marks that make a line a list item, an indent or a term. */
const LINE_MARKERS = /^[*#:;]+[ \t]*/gm;

/** A section's opening text as plain text of up to 200 characters, or undefined when it says next to nothing. */
function sectionPreview(body: string): string | undefined {
  const prose = body.replace(ARTICLE_NOTES, "").replace(LINE_MARKERS, "");
  const text = cleanWikiMarkup(prose, 200);
  return text.length > 20 ? text : undefined;
}

/** `fetchWikiSections`, with previews of the first level-2 sections. */
export async function fetchWikiSectionPreviews(
  name: string,
  page: WikiPageRef | undefined
): Promise<Array<WikiSectionEntry & { preview?: string }> | null> {
  const article = await findArticle(name, page);
  if (!article) return null;
  const sections = articleSections(article.wikitext);
  const previewed = new Set(
    sections.filter(({ entry }) => entry.level === 2).slice(0, PREVIEWED_SECTIONS)
  );
  return sections.map((section) => ({
    ...section.entry,
    preview: previewed.has(section) ? sectionPreview(section.body) : undefined,
  }));
}

/**
 * The pictures of a country's article with thumbnail URLs: empty when it has none. Null when no wiki has an article by
 * that name; a nation with its own page gets an empty list even if that page is missing.
 */
export async function fetchWikiPageImages(
  name: string,
  page: WikiPageRef | undefined
): Promise<Array<{
  title: string;
  url: string;
  thumbUrl: string;
  width: number;
  height: number;
}> | null> {
  // A country's own page is on one wiki, so only a name has to be placed first
  const from = page ?? (await findArticle(name, undefined));
  if (!from) return null;
  const images = await wikiBridgePageImages(from.title, {
    excludePatterns: EXCLUDED_IMAGE_PATTERNS,
    wiki: from.wiki,
  });
  return images ?? [];
}

/** The lead's paragraphs as HTML; its wiki links open `wiki`'s pages in the reader. */
function richIntroParagraphs(wikitext: string, wiki: WikiSource): string[] {
  const beforeFirstHeading = leadSection(wikitext, /\{\{\s*Infobox/i);

  // Clean wikitext templates, refs, categories, files
  const cleanContent = stripCommonWikiMarkup(beforeFirstHeading)
    .replace(/\n\n+/g, "|||PARA|||")
    .replace(/[ \t]+/g, " ")
    .replace(/\n/g, " ")
    .trim();

  // Convert wiki links to HTML
  const linkBase = process.env.NEXT_PUBLIC_BASE_PATH || process.env.BASE_PATH || "";
  const processedContent = cleanContent
    .replace(/\[\[([^[\]|]+)\|([^[\]]+?)\]\]/g, (_, pg: string, display: string) => {
      if (pg.toLowerCase().includes("template:")) return "";
      return `<a href="${linkBase}${wikiReaderPath(pg, wiki)}" class="wiki-link text-blue-600 dark:text-blue-400 hover:text-blue-500 dark:hover:text-blue-300 underline" target="_blank" rel="noopener noreferrer">${display}</a>`;
    })
    .replace(/\[\[([^[\]]+?)\]\]/g, (_, pg: string) => {
      if (pg.toLowerCase().includes("template:")) return "";
      return `<a href="${linkBase}${wikiReaderPath(pg, wiki)}" class="wiki-link text-blue-600 dark:text-blue-400 hover:text-blue-500 dark:hover:text-blue-300 underline" target="_blank" rel="noopener noreferrer">${pg}</a>`;
    })
    .replace(
      /\[([^\s\]]+)\s+([^\]]+)\]/g,
      '<a href="$1" class="external-link text-green-600 dark:text-green-400 hover:text-green-500 dark:hover:text-green-300 underline" target="_blank">$2</a>'
    )
    .replace(/'''([^']*)'''/g, '<strong class="font-semibold text-foreground">$1</strong>')
    .replace(/''([^']*)''/g, '<em class="italic text-muted-foreground">$1</em>');

  // Split into paragraphs, filter short/empty
  return processedContent
    .split("|||PARA|||")
    .map((p) => p.trim())
    .filter((p) => p.length > 50)
    .slice(0, 5);
}

/**
 * The lead of a country's article as HTML paragraphs, with the article's address. An article without a lead (a
 * stub, or only an infobox before the first heading) has no paragraphs; null means there is no article.
 */
export async function fetchWikiRichIntro(
  name: string,
  page: WikiPageRef | undefined
): Promise<{ paragraphs: string[]; wikiUrl: string } | null> {
  const article = await findArticle(name, page);
  if (!article) return null;
  const { title, wiki, wikitext } = article;
  return {
    paragraphs: richIntroParagraphs(wikitext, wiki),
    wikiUrl: wikiReaderPath(title, wiki),
  };
}

/**
 * Bulk-fetch rich wiki intros for up to 50 countries.
 * Resolves IxWiki pages from PostgreSQL first, then batches all remaining sister-wiki titles into a single
 * pipe-delimited MediaWiki API call per sister wiki (`getBatchWikitext`) so map loads never fan out 20 concurrent
 * single-title HTTP requests against the 8-in-flight upstream limiter.
 */
export async function fetchBulkWikiRichIntros(
  countries: Array<{ name: string; id?: string }>,
  pages: Map<string, WikiPageRef>
): Promise<Record<string, { paragraphs: string[]; wikiUrl: string } | null>> {
  const results: Record<string, { paragraphs: string[]; wikiUrl: string } | null> = {};
  const sisterBatchByWiki = new Map<WikiSource, Set<string>>();
  const pendingSisterCountries: Array<{ name: string; page: WikiPageRef }> = [];
  // One wiki that can't answer must not fail the other countries (`firstFound` has logged it)
  const introOrNull = (name: string, page: WikiPageRef) =>
    fetchWikiRichIntro(name, page).catch(() => null);

  await Promise.all(
    countries.map(async ({ name, id }) => {
      const own = id ? pages.get(id) : undefined;
      if (own && own.wiki !== "ixwiki") {
        let set = sisterBatchByWiki.get(own.wiki);
        if (!set) {
          set = new Set();
          sisterBatchByWiki.set(own.wiki, set);
        }
        set.add(own.title);
        pendingSisterCountries.push({ name, page: own });
        return;
      }

      // Try IxWiki first (local PostgreSQL lookup)
      const ixTitle = own?.title ?? name;
      const ixIntro = await introOrNull(name, { title: ixTitle, wiki: "ixwiki" });
      if (ixIntro || own?.wiki === "ixwiki") {
        results[name] = ixIntro;
        return;
      }

      // No own page and not on IxWiki: queue for batched iiwiki lookup
      let iiSet = sisterBatchByWiki.get("iiwiki");
      if (!iiSet) {
        iiSet = new Set();
        sisterBatchByWiki.set("iiwiki", iiSet);
      }
      iiSet.add(name);
      pendingSisterCountries.push({ name, page: { title: name, wiki: "iiwiki" } });
    })
  );

  // Warm the bridge cache with 1 batched MediaWiki request per sister wiki
  for (const [wiki, titleSet] of sisterBatchByWiki.entries()) {
    if (titleSet.size > 0) {
      await getBatchWikitext(Array.from(titleSet), wiki);
    }
  }

  await Promise.all(
    pendingSisterCountries.map(async ({ name, page }) => {
      results[name] = await introOrNull(name, page);
    })
  );

  return results;
}
