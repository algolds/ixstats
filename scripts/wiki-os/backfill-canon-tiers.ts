/**
 * Grandfather every IxWiki main-namespace page that has no canon tier record yet: the tier its newest revision
 * declares goes in force as it stands (no page's banner changes meaning), with one `grandfathered` event. A page
 * that declares Common Core also gets `pendingCommonCore = "add"`, so it waits in the stewards' queue and stays
 * canon until a steward ratifies it (docs/systems/lore-canon-tiers.md, runbook step 6).
 *   bun scripts/wiki-os/backfill-canon-tiers.ts [--dry-run]
 * Idempotent: a page with a record is left alone, so a second run writes nothing, and a page the render path
 * recorded meanwhile is skipped. `--dry-run` reads and counts, writing nothing. Pages with no live revision have
 * nothing to read and are counted as `noRevision`.
 */
import { db } from "~/server/db";
import { declaredTier, type BaseTier } from "~/lib/lore/canon-tiers";
import { templateResolver } from "~/lib/wiki-os/services/canon-tier-service";

const SOURCE = "ixwiki";
const BATCH = 200;
const COMMON_CORE_NOTE = "Common Core declared; waits for a steward to ratify it";

interface Counts {
  canon: number;
  draft: number;
  future: number;
  non_canon: number;
  commonCorePending: number;
  noRevision: number;
}

interface Plan {
  articleId: string;
  baseTier: BaseTier;
  commonCore: boolean;
  revisionId: string;
}

async function nextBatch(after: string) {
  return db.wikiArticle.findMany({
    where: { source: SOURCE, namespace: 0, loreTier: null, id: { gt: after } },
    orderBy: { id: "asc" },
    take: BATCH,
    select: {
      id: true,
      revisions: {
        where: { parked: false },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 1,
        select: { id: true, wikitext: true },
      },
    },
  });
}

/** Writes the plans whose pages still have no record; returns the plans it wrote. */
async function writeBatch(plans: readonly Plan[]): Promise<Plan[]> {
  return db.$transaction(async (tx) => {
    const recorded = await tx.lorePageTier.findMany({
      where: { articleId: { in: plans.map((plan) => plan.articleId) } },
      select: { articleId: true },
    });
    const taken = new Set(recorded.map((row) => row.articleId));
    const fresh = plans.filter((plan) => !taken.has(plan.articleId));
    await tx.lorePageTier.createMany({
      data: fresh.map((plan) => ({
        articleId: plan.articleId,
        baseTier: plan.baseTier,
        pendingAwaiting: [],
        pendingCommonCore: plan.commonCore ? "add" : null,
        lastRevisionId: plan.revisionId,
        // What this revision declares is the page's remembered declaration, so the next edit is compared with it
        lastDeclaredBase: plan.baseTier,
        lastDeclaredCommonCore: plan.commonCore,
      })),
      skipDuplicates: true,
    });
    await tx.loreTierEvent.createMany({
      data: fresh.map((plan) => ({
        articleId: plan.articleId,
        kind: "grandfathered",
        toTier: plan.baseTier,
        revisionId: plan.revisionId,
        note: plan.commonCore ? COMMON_CORE_NOTE : null,
      })),
    });
    return fresh;
  });
}

function tally(counts: Counts, plans: readonly Plan[]): void {
  for (const plan of plans) {
    counts[plan.baseTier]++;
    if (plan.commonCore) counts.commonCorePending++;
  }
}

export async function grandfather(dryRun: boolean): Promise<Counts> {
  const resolve = await templateResolver();
  const counts: Counts = {
    canon: 0,
    draft: 0,
    future: 0,
    non_canon: 0,
    commonCorePending: 0,
    noRevision: 0,
  };
  let after = "";
  for (;;) {
    const articles = await nextBatch(after);
    if (articles.length === 0) return counts;
    after = articles[articles.length - 1]?.id ?? after;

    const plans: Plan[] = [];
    for (const article of articles) {
      const revision = article.revisions[0];
      if (!revision) {
        counts.noRevision++;
        continue;
      }
      const declared = declaredTier(revision.wikitext, resolve);
      plans.push({
        articleId: article.id,
        baseTier: declared.base,
        commonCore: declared.commonCore,
        revisionId: revision.id,
      });
    }
    tally(counts, dryRun || plans.length === 0 ? plans : await writeBatch(plans));
  }
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes("--dry-run");
  const counts = await grandfather(dryRun);
  const label = dryRun ? "dry run (would write)" : "done";
  console.log(
    `${label}: canon ${counts.canon}, draft ${counts.draft}, future ${counts.future}, ` +
      `non_canon ${counts.non_canon}, Common Core pending ratification ${counts.commonCorePending}, ` +
      `no revision ${counts.noRevision}`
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
