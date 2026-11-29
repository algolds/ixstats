/**
 * Render the IxWiki pages whose link rows are missing or predate the prose flag, so `wiki_links` carries every
 * page's links with `isProse` set and why-chains and the orphan count have a graph to read
 * (docs/systems/lore-canon-tiers.md, runbook step 6). `renderArticle` stores what MediaWiki reports about the page
 * (links, templates, images, categories) and records its canon tier.
 *   bun scripts/wiki-os/backfill-render-links.ts [--all] [--limit N] [--dry-run] [--since ISO]
 * Pages: published ixwiki pages whose wikitext contains `[[` and that have no prose link row: no `wiki_links` row
 * at all, or only rows written before the flag existed (`isProse = false`). `--all` takes every published page. One
 * at a time, oldest `updatedAt` first. Resumable: a page rendered after the run's start (`htmlSyncedAt`) is skipped,
 * so a page the cron got to meanwhile costs nothing; to resume an `--all` run after a stop, pass the start time it
 * printed as `--since`.
 * `--dry-run` counts the pages and renders nothing. Needs the loopback renderer in production
 * (`WIKIOS_MEDIAWIKI_INTERNAL_URL`); without it the script says so and stops. Run it after `backfill-redirects.ts` and `backfill-canon-tiers.ts`.
 */
import { db } from "~/server/db";
import { loopbackRendererMissing } from "~/lib/wiki-os/config";
import { renderArticle } from "~/lib/wiki-os/services/render-service";

const SOURCE = "ixwiki";
const PROGRESS_EVERY = 100;

interface Options {
  all: boolean;
  dryRun: boolean;
  limit: number;
  since: Date;
}

interface Counts {
  rendered: number;
  skipped: number;
  failed: number;
}

interface Candidate {
  id: string;
  title: string;
}

function readOptions(argv: string[], now: Date): Options {
  const value = (flag: string): string | undefined => argv[argv.indexOf(flag) + 1];
  const limit = argv.includes("--limit") ? Number(value("--limit")) : Number.POSITIVE_INFINITY;
  if (!(limit > 0)) throw new Error("--limit takes a positive number");
  const since = argv.includes("--since") ? new Date(value("--since") ?? "") : now;
  if (Number.isNaN(since.getTime())) throw new Error("--since takes an ISO date and time");
  return { all: argv.includes("--all"), dryRun: argv.includes("--dry-run"), limit, since };
}

/** The pages to render, oldest `updatedAt` first. */
async function candidates(options: Options): Promise<Candidate[]> {
  const cap = Number.isFinite(options.limit) ? options.limit : null;
  return db.$queryRaw<Candidate[]>`
    SELECT a.id, a.title FROM wiki_articles a
    WHERE a.source = ${SOURCE} AND a.status = 'PUBLISHED'
      AND (a."htmlSyncedAt" IS NULL OR a."htmlSyncedAt" <= ${options.since})
      AND (
        ${options.all}::boolean
        OR (
          a.wikitext LIKE '%[[%'
          AND NOT EXISTS (
            SELECT 1 FROM wiki_links l WHERE l."sourceArticleId" = a.id AND l."isProse"
          )
        )
      )
    ORDER BY a."updatedAt" ASC, a.id ASC
    LIMIT ${cap}`;
}

/** True when the cron or a reader rendered the page after the run began. */
async function renderedSince(id: string, since: Date): Promise<boolean> {
  const row = await db.wikiArticle.findUnique({ where: { id }, select: { htmlSyncedAt: true } });
  return row?.htmlSyncedAt != null && row.htmlSyncedAt > since;
}

async function renderOne(page: Candidate, since: Date, counts: Counts): Promise<void> {
  if (await renderedSince(page.id, since)) {
    counts.skipped++;
    return;
  }
  try {
    const result = await renderArticle(page.id);
    if (result.ok) counts.rendered++;
    else counts.failed++;
  } catch (error) {
    counts.failed++;
    console.warn(
      `failed "${page.title}": ${error instanceof Error ? error.message : String(error)}`
    );
  }
}

async function main(): Promise<void> {
  if (loopbackRendererMissing()) {
    console.error(
      "WIKIOS_MEDIAWIKI_INTERNAL_URL is not set to the private render engine: this backfill renders every page through " +
        "MediaWiki and refuses to go through the public wiki. Set it (runbook step 6) and run again."
    );
    process.exitCode = 1;
    return;
  }
  const startedAt = new Date();
  const options = readOptions(process.argv.slice(2), startedAt);
  const pages = await candidates(options);
  console.log(`${pages.length} pages to render (run started ${options.since.toISOString()})`);
  if (options.dryRun) return;

  const counts: Counts = { rendered: 0, skipped: 0, failed: 0 };
  for (const [index, page] of pages.entries()) {
    await renderOne(page, options.since, counts);
    if ((index + 1) % PROGRESS_EVERY === 0) {
      console.log(
        `${index + 1} of ${pages.length}: rendered ${counts.rendered}, skipped ${counts.skipped}, failed ${counts.failed}`
      );
    }
  }
  console.log(
    `done: rendered ${counts.rendered}, skipped ${counts.skipped}, failed ${counts.failed}`
  );
}

if (require.main === module) {
  main()
    .catch((error) => {
      console.error(error);
      process.exitCode = 1;
    })
    .finally(() => void db.$disconnect());
}
