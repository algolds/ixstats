/**
 * Backfill classic IxWiki's redirects into `wiki_articles`: the full sync filters them out, so why-chains and
 * red-link counts cannot step through them. Reads the redirect lists of the Template (10) then main (0) namespaces
 * from classic's API (read-only), skips titles WikiOS already has a row for, and imports the rest through
 * `syncLatestRevision`, which sets `redirectTargetSlug` from the `#REDIRECT` text.
 *   bun scripts/wiki-os/backfill-redirects.ts [--dry-run] [--limit N]
 * `--dry-run` reads the lists and counts, importing nothing. Sequential, 250 ms between imports. Idempotent.
 */
import { db } from "~/server/db";
import { canonicalizeTitle } from "~/lib/wiki-os/core/title";
import {
  listClassicRedirects,
  syncLatestRevision,
} from "~/lib/wiki-os/services/inbound-revision-sync";

const SOURCE = "ixwiki";
const PAUSE_MS = 250;

interface BackfillCounts {
  imported: number;
  known: number;
  skipped: number;
  failed: number;
}

interface BackfillOptions {
  dryRun: boolean;
  limit: number;
}

function readOptions(argv: string[]): BackfillOptions {
  const at = argv.indexOf("--limit");
  const limit = at === -1 ? Number.POSITIVE_INFINITY : Number(argv[at + 1]);
  if (!(limit > 0)) throw new Error("--limit takes a positive number");
  return { dryRun: argv.includes("--dry-run"), limit };
}

async function hasRow(title: string): Promise<boolean> {
  const canon = canonicalizeTitle(title, { source: SOURCE });
  if (!canon) return false;
  const row = await db.wikiArticle.findUnique({
    where: { source_title: { source: SOURCE, title: canon.title } },
    select: { id: true },
  });
  return row !== null;
}

async function importOne(title: string, counts: BackfillCounts): Promise<void> {
  try {
    const outcome = await syncLatestRevision(title);
    if (outcome === "skipped") counts.skipped++;
    else if (outcome === "known") counts.known++;
    else counts.imported++;
  } catch (error) {
    counts.failed++;
    console.warn(`failed "${title}": ${error instanceof Error ? error.message : String(error)}`);
  }
  await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
}

async function backfillRedirects(options: BackfillOptions): Promise<BackfillCounts> {
  const counts: BackfillCounts = { imported: 0, known: 0, skipped: 0, failed: 0 };
  let seen = 0;
  for (const namespace of [10, 0] as const) {
    for await (const title of listClassicRedirects(namespace)) {
      if (seen++ >= options.limit) return counts;
      if (await hasRow(title)) counts.known++;
      else if (options.dryRun) counts.imported++;
      else await importOne(title, counts);
    }
  }
  return counts;
}

async function main(): Promise<void> {
  const options = readOptions(process.argv.slice(2));
  const counts = await backfillRedirects(options);
  const label = options.dryRun ? "dry run (imported = would import)" : "done";
  console.log(
    `${label}: imported ${counts.imported}, known ${counts.known}, skipped ${counts.skipped}, failed ${counts.failed}`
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
