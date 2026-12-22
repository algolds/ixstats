/**
 * The scheduled-job table. cron-runner.mjs is the ONLY scheduler: it imports every
 * row's module at startup (exiting non-zero if any fails), schedules the rows named in
 * CRON_ENABLED_JOBS, and runs each one under the job lease `lockName`
 * (src/lib/system/job-lock.ts), recording every run as a CronRun row (src/lib/system/cron-runs.ts).
 *
 * Adding a job: add a row here (jobs.test.ts checks `modulePath` and `exportName` against the
 * source), then the operator adds its name to CRON_ENABLED_JOBS. Lock names are shared with any
 * manual trigger of the same job; never rename one without updating those callers.
 *
 * Static imports stay out of this file: `load` imports each job lazily so the table can be read
 * without loading Prisma.
 */
import { isValidCronPattern } from "./scheduler";

type CronJobResult = object | number;
type CronJobRun = () => Promise<CronJobResult>;

interface CronJobDefinition {
  /** Stable kebab-case id; used in CRON_ENABLED_JOBS. */
  name: string;
  /** 5-field UTC cron. */
  defaultSchedule: string;
  /** SystemConfig key whose value may override the schedule. */
  scheduleConfigKey?: string;
  /** Lease name (withJobLock). Jobs sharing a name never overlap. */
  lockName: string;
  /** Lease length; keep it above the job's worst-case run time. */
  timeoutMs: number;
  /** `~/` specifier of the module `load` imports (checked by jobs.test.ts). */
  modulePath: string;
  exportName: string;
  load: () => Promise<CronJobRun>;
}

const MINUTE = 60_000;

export const CRON_JOBS: readonly CronJobDefinition[] = [
  {
    name: "auction-completion",
    defaultSchedule: "* * * * *",
    lockName: "auction-completion",
    timeoutMs: 5 * MINUTE,
    modulePath: "~/lib/economy/auction-completion-cron",
    exportName: "processExpiredAuctions",
    load: async () =>
      (await import("~/lib/economy/auction-completion-cron")).processExpiredAuctions,
  },
  {
    // Every 10 minutes: due listings end, their copies unlock and a share of the listing fee comes back.
    name: "listing-expiry",
    defaultSchedule: "*/10 * * * *",
    lockName: "listing-expiry",
    timeoutMs: 5 * MINUTE,
    modulePath: "~/server/modules/cards/market/listing-expiry-cron",
    exportName: "processExpiredListings",
    load: async () =>
      (await import("~/server/modules/cards/market/listing-expiry-cron")).processExpiredListings,
  },
  {
    // Midnight UTC: the Vault dividend for the day just ended, plus any of the last 7 days still unsettled.
    name: "vault-dividend",
    defaultSchedule: "0 0 * * *",
    scheduleConfigKey: "cronSchedule_vaultDividend",
    lockName: "vault-dividend",
    timeoutMs: 30 * MINUTE,
    modulePath: "~/server/cron/vault-dividend-cron",
    exportName: "runVaultDividend",
    load: async () => (await import("~/server/cron/vault-dividend-cron")).runVaultDividend,
  },
  {
    // Every 6 h: market medians per card and finish, then each card's reference value.
    name: "card-values",
    defaultSchedule: "0 */6 * * *",
    scheduleConfigKey: "cronSchedule_cardValue",
    lockName: "card-value",
    timeoutMs: 30 * MINUTE,
    modulePath: "~/server/modules/cards/market-values",
    exportName: "runCardMarketValues",
    load: async () => (await import("~/server/modules/cards/market-values")).runCardMarketValues,
  },
  {
    // The holding XP tick for every copy held a day or more (no event rows), once per UTC day at 03:30. The later
    // hours retry a failed or missed run; once the day is claimed, each is one SystemConfig read that skips.
    name: "card-holding-xp",
    defaultSchedule: "30 3-23 * * *",
    lockName: "card-holding-xp",
    timeoutMs: 10 * MINUTE,
    modulePath: "~/server/modules/cards/holding-xp",
    exportName: "runHoldingXpTick",
    load: async () => {
      const [{ runHoldingXpTick }, { db }] = await Promise.all([
        import("~/server/modules/cards/holding-xp"),
        import("~/server/db"),
      ]);
      return () => runHoldingXpTick(db);
    },
  },
  {
    // Queues the daily lore import per switched-on wiki; the card-import-jobs run works the items.
    name: "lore-card-generation",
    defaultSchedule: "0 2 * * *",
    lockName: "lore-card-generation",
    timeoutMs: 10 * MINUTE,
    modulePath: "~/server/modules/cards/cards.daily-import",
    exportName: "queueDailyLoreImports",
    load: async () =>
      (await import("~/server/modules/cards/cards.daily-import")).queueDailyLoreImports,
  },
  {
    // Card imports (the cards admin's Imports tab and the daily import). The admin's Start also kicks a run.
    name: "card-import-jobs",
    defaultSchedule: "* * * * *",
    lockName: "card-import-jobs",
    timeoutMs: 5 * MINUTE,
    modulePath: "~/server/modules/cards/cards.import-jobs",
    exportName: "runQueuedCardImports",
    load: async () =>
      (await import("~/server/modules/cards/cards.import-jobs")).runQueuedCardImports,
  },
  {
    name: "lorewards-full-sync",
    defaultSchedule: "0 6 * * *",
    scheduleConfigKey: "cronSchedule_lorewardsScoring",
    lockName: "lorewards",
    timeoutMs: 60 * MINUTE,
    modulePath: "~/lib/lorewards/sync",
    exportName: "fullSync",
    load: async () => (await import("~/lib/lorewards/sync")).fullSync,
  },
  {
    // Same lock as lorewards-full-sync: the two never overlap. The bot's webhook is the primary source; this fills its
    // gaps from the current year's OOL page.
    name: "lorewards-ool-backfill",
    defaultSchedule: "20 * * * *",
    lockName: "lorewards",
    timeoutMs: 10 * MINUTE,
    modulePath: "~/lib/lorewards/sync",
    exportName: "backfillCurrentYearFromOOL",
    load: async () => (await import("~/lib/lorewards/sync")).backfillCurrentYearFromOOL,
  },
  {
    name: "trade-expiry",
    defaultSchedule: "*/5 * * * *",
    lockName: "trade-expiry",
    timeoutMs: 5 * MINUTE,
    modulePath: "~/lib/economy/trade-expiry-cron",
    exportName: "processExpiredTrades",
    load: async () => (await import("~/lib/economy/trade-expiry-cron")).processExpiredTrades,
  },
  {
    name: "sports-season-advance",
    defaultSchedule: "*/15 * * * *",
    lockName: "sports-advance",
    timeoutMs: 30 * MINUTE,
    modulePath: "~/lib/sports/season-cron",
    exportName: "advanceSportsSeasons",
    load: async () => {
      const [{ advanceSportsSeasons }, { db }] = await Promise.all([
        import("~/lib/sports/season-cron"),
        import("~/server/db"),
      ]);
      return () => advanceSportsSeasons(db);
    },
  },
  {
    name: "elections",
    defaultSchedule: "*/10 * * * *",
    lockName: "elections",
    timeoutMs: 10 * MINUTE,
    modulePath: "~/lib/government/election-cron",
    exportName: "processDueElections",
    load: async () => (await import("~/lib/government/election-cron")).processDueElections,
  },
  {
    name: "politics-drift",
    defaultSchedule: "0 */6 * * *",
    lockName: "politics-drift",
    timeoutMs: 30 * MINUTE,
    modulePath: "~/lib/government/politics-drift-cron",
    exportName: "runPoliticsDrift",
    load: async () => (await import("~/lib/government/politics-drift-cron")).runPoliticsDrift,
  },
  {
    name: "diplomatic-drift",
    defaultSchedule: "0 */6 * * *",
    lockName: "diplomatic-drift",
    timeoutMs: 30 * MINUTE,
    modulePath: "~/lib/diplomacy/drift-cron",
    exportName: "runDiplomaticDrift",
    load: async () => (await import("~/lib/diplomacy/drift-cron")).runDiplomaticDrift,
  },
  {
    // Every 6 h: expires lapsed policies and debits policy upkeep, once per budget year.
    name: "policy-maintenance",
    defaultSchedule: "0 */6 * * *",
    lockName: "policy-maintenance",
    timeoutMs: 30 * MINUTE,
    modulePath: "~/lib/policies/maintenance-cron",
    exportName: "runPolicyMaintenanceDebits",
    load: async () => (await import("~/lib/policies/maintenance-cron")).runPolicyMaintenanceDebits,
  },
  {
    name: "national-issues",
    defaultSchedule: "*/30 * * * *",
    lockName: "national-issues",
    timeoutMs: 30 * MINUTE,
    modulePath: "~/lib/national-issues/generation-cron",
    exportName: "generateNationalIssues",
    load: async () =>
      (await import("~/lib/national-issues/generation-cron")).generateNationalIssues,
  },
  {
    name: "wiki-recentchanges",
    defaultSchedule: "*/10 * * * *",
    scheduleConfigKey: "cronSchedule_wikiRecentChanges",
    lockName: "wiki-recentchanges",
    timeoutMs: 10 * MINUTE,
    modulePath: "~/lib/wiki-os/services/auto-sync-service",
    exportName: "runAutoSyncCycle",
    load: async () => (await import("~/lib/wiki-os/services/auto-sync-service")).runAutoSyncCycle,
  },
  {
    // Applies the outbox of WikiOS writes (saves, moves, deletes, protections) to classic MediaWiki. The lock is
    // shared with the in-process run a save kicks (mirror-outbox.ts MIRROR_LOCK_NAME): never rename one alone.
    name: "wiki-mirror",
    defaultSchedule: "* * * * *",
    lockName: "wiki-mirror",
    // Longer than a cycle can take (it starts nothing after 50 s, and an attempt is cut off after 6 minutes: see
    // mirror-worker.ts MAX_CYCLE_MS / LOCK_TIMEOUT_MS, which a test keeps in step), so the lock never expires mid-attempt.
    timeoutMs: 10 * MINUTE,
    modulePath: "~/lib/wiki-os/services/mirror-worker",
    exportName: "runMirrorCycle",
    load: async () => (await import("~/lib/wiki-os/services/mirror-worker")).runMirrorCycle,
  },
  {
    // Renders the articles a changed template (or an import) left stale, two at a time, in the background.
    name: "wiki-render-stale",
    defaultSchedule: "* * * * *",
    lockName: "wiki-render-stale",
    timeoutMs: 55_000,
    modulePath: "~/lib/wiki-os/services/render-service",
    exportName: "renderStaleBatch",
    load: async () => (await import("~/lib/wiki-os/services/render-service")).renderStaleBatch,
  },
  {
    // Weekly gold proof against the live site: render parity sample, full editor round trip, bench sample
    // (docs/audits/wikios-proof/README.md). The deploy's predeploy check holds the same lease, so it never runs
    // mid-deploy; the module kills the CLI after 80 minutes, inside the 90-minute lease.
    name: "wikios-proof",
    defaultSchedule: "30 5 * * 1",
    scheduleConfigKey: "cronSchedule_wikiosProof",
    lockName: "wikios-proof",
    timeoutMs: 90 * MINUTE,
    modulePath: "~/server/cron/wikios-proof-cron",
    exportName: "runWikiosProof",
    load: async () => (await import("~/server/cron/wikios-proof-cron")).runWikiosProof,
  },
  {
    // Re-renders forum posts left with a fallback render, an older pipeline, or an older template (forum foundation §3).
    name: "forum-render-stale",
    defaultSchedule: "*/2 * * * *",
    lockName: "forum-render-stale",
    timeoutMs: 110_000,
    modulePath: "~/server/modules/thinkpages-forum/render-stale",
    exportName: "renderStaleForumPosts",
    load: async () =>
      (await import("~/server/modules/thinkpages-forum/render-stale")).renderStaleForumPosts,
  },
  {
    // Once per new IxTime year, remind each owned country to set that year's budget.
    name: "budget-year-rollover",
    defaultSchedule: "41 * * * *",
    lockName: "budget-year-rollover",
    timeoutMs: 10 * MINUTE,
    modulePath: "~/lib/government/budget-year-rollover-cron",
    exportName: "runBudgetYearRollover",
    load: async () =>
      (await import("~/lib/government/budget-year-rollover-cron")).runBudgetYearRollover,
  },
  {
    // Persists the economic projection into stored current* stats + monthly history,
    // then refreshes stored internal stability (viewing it no longer writes, MC-13).
    // Same lock as the admin forceRecalculation button.
    name: "stat-progression",
    defaultSchedule: "23 */6 * * *",
    scheduleConfigKey: "cronSchedule_statProgression",
    lockName: "stat-progression",
    timeoutMs: 30 * MINUTE,
    modulePath: "~/server/cron/stat-progression",
    exportName: "runStatProgression",
    load: async () => {
      const { runStatProgression } = await import("~/server/cron/stat-progression");
      const { refreshStoredInternalStability } = await import("~/lib/statecraft/stability-store");
      const { db } = await import("~/server/db");
      const { ActivityHooks } = await import("~/lib/activity/hooks");
      const { isSwitchedOn } = await import("~/server/shared/config-kv");
      return async () => {
        if (!(await isSwitchedOn(db, "autoUpdate"))) {
          return { skipped: "Auto calculations are switched off in the platform settings" };
        }
        return {
          ...(await runStatProgression({
            db,
            onEconomicTierChange: ({ countryId, from, to }) =>
              ActivityHooks.Economic.onEconomicTierChange(countryId, from, to),
          })),
          stability: await refreshStoredInternalStability(db),
        };
      };
    },
  },
  {
    // Engagement-decay trending for ThinkPages posts + TrendingTopic hashtags; also reconciles
    // the posts' like/reply/repost counters.
    name: "thinkpages-trending",
    defaultSchedule: "*/15 * * * *",
    scheduleConfigKey: "cronSchedule_thinkpagesTrending",
    lockName: "thinkpages-trending",
    timeoutMs: 10 * MINUTE,
    modulePath: "~/lib/thinkpages/trending-cron",
    exportName: "runThinkPagesTrending",
    load: async () => (await import("~/lib/thinkpages/trending-cron")).runThinkPagesTrending,
  },
  {
    name: "story-chain-wiki-sync",
    defaultSchedule: "*/15 * * * *",
    lockName: "story-chain-wiki-sync",
    timeoutMs: 5 * MINUTE,
    modulePath: "~/server/modules/action-links/wiki-sync",
    exportName: "syncPendingChainWikis",
    load: async () =>
      (await import("~/server/modules/action-links/wiki-sync")).syncPendingChainWikis,
  },
  {
    // Evaluates achievements (account-level and active-country) for users seen recently.
    name: "achievements-evaluate",
    defaultSchedule: "41 * * * *",
    lockName: "achievements-evaluate",
    timeoutMs: 30 * MINUTE,
    modulePath: "~/lib/achievements/evaluate-cron",
    exportName: "runAchievementsEvaluate",
    load: async () => (await import("~/lib/achievements/evaluate-cron")).runAchievementsEvaluate,
  },
  {
    // Exchange (₷): recomputes the sector indices, rebalances the sector funds, applies due
    // company decisions and refreshes fair values (docs/systems/exchange.md).
    name: "exchange-market",
    defaultSchedule: "7 */6 * * *",
    lockName: "exchange-market",
    timeoutMs: 15 * MINUTE,
    modulePath: "~/lib/exchange/market",
    exportName: "runExchangeMarketTick",
    load: async () => {
      const [{ runExchangeMarketTick }, { db }] = await Promise.all([
        import("~/lib/exchange/market"),
        import("~/server/db"),
      ]);
      return () => runExchangeMarketTick(db);
    },
  },
  {
    // Exchange (₷): cancels OPEN contracts never awarded within 3 days of their bidding window
    // closing, refunding escrow once (idempotent).
    name: "exchange-contract-expiry",
    defaultSchedule: "*/15 * * * *",
    lockName: "exchange-contract-expiry",
    timeoutMs: 10 * MINUTE,
    modulePath: "~/lib/exchange/expiry",
    exportName: "expireLapsedContracts",
    load: async () => {
      const [{ expireLapsedContracts }, { db }] = await Promise.all([
        import("~/lib/exchange/expiry"),
        import("~/server/db"),
      ]);
      return () => expireLapsedContracts(db);
    },
  },
  {
    // Realm source sync: runs each realm whose own schedule is due (RealmSourceSync.intervalHours), one realm at
    // a time; each realm's run also holds its own `realm-source-sync:<realmId>` lease, shared with manual runs.
    name: "realm-source-sync",
    defaultSchedule: "37 * * * *",
    lockName: "realm-source-sync",
    timeoutMs: 120 * MINUTE,
    modulePath: "~/server/modules/realms/realms.source-sync",
    exportName: "runDueSourceSyncs",
    load: async () => {
      const [{ runDueSourceSyncs, LIVE_RUN_DEPS }, { db }] = await Promise.all([
        import("~/server/modules/realms/realms.source-sync"),
        import("~/server/db"),
      ]);
      return () => runDueSourceSyncs(db, LIVE_RUN_DEPS);
    },
  },
  {
    // Realm content terms (ToS §2.7, §2.8): warns and releases inactive realm nations, purges due material holds.
    name: "realm-inactivity",
    defaultSchedule: "23 4 * * *",
    lockName: "realm-inactivity",
    timeoutMs: 30 * MINUTE,
    modulePath: "~/server/modules/realms/realms.inactivity",
    exportName: "liveRealmInactivity",
    load: async () => {
      const [{ liveRealmInactivity }, { db }] = await Promise.all([
        import("~/server/modules/realms/realms.inactivity"),
        import("~/server/db"),
      ]);
      return () => liveRealmInactivity(db);
    },
  },
  {
    // Geo profiles (docs/systems/maps.md): recomputes, one country at a time, the profiles (and their map-derived
    // resources) an admin queued with geoCore.recalculateGeoProfiles, plus any country still missing one.
    name: "geo-profiles",
    defaultSchedule: "*/5 * * * *",
    lockName: "geo-profiles",
    // Above the run's own budget (GEO_PROFILE_RUN_BUDGET_MS, 20 min), so the lease never expires mid-country.
    timeoutMs: 30 * MINUTE,
    modulePath: "~/server/api/routers/geo/core/profile-job",
    exportName: "runGeoProfileRecalculation",
    load: async () => {
      const [{ runGeoProfileRecalculation }, { db }] = await Promise.all([
        import("~/server/api/routers/geo/core/profile-job"),
        import("~/server/db"),
      ]);
      return () => runGeoProfileRecalculation(db);
    },
  },
  {
    // Map tiles (docs/systems/maps.md): renders z0-3 of a published realm's altitudes, rivers and lakes when its map
    // version has changed, so the first visitor finds them cached, and removes tile folders of outlived versions.
    // Needs MAP_TILE_DIR to match the web server's (their working directories differ).
    name: "map-tiles",
    defaultSchedule: "*/5 * * * *",
    lockName: "map-tiles",
    // Above the run's own budget (MAP_TILE_RUN_BUDGET_MS, 15 min), so the lease never expires mid-tile.
    timeoutMs: 25 * MINUTE,
    modulePath: "~/server/modules/maps/tile-prerender",
    exportName: "runMapTilePrerender",
    load: async () => {
      const [{ runMapTilePrerender }, { db }] = await Promise.all([
        import("~/server/modules/maps/tile-prerender"),
        import("~/server/db"),
      ]);
      return () => runMapTilePrerender(db);
    },
  },
  {
    // Realm map imports (docs/systems/maps.md): runs queued analyses (PNG tracing in a worker thread) and any
    // apply job the web process left queued, one realm at a time under `map-import:<realmId>` leases.
    name: "map-import",
    defaultSchedule: "* * * * *",
    lockName: "map-import",
    timeoutMs: 30 * MINUTE,
    modulePath: "~/server/modules/maps/map-import.jobs",
    exportName: "runQueuedMapImports",
    load: async () => {
      const [{ runQueuedMapImports }, { db }] = await Promise.all([
        import("~/server/modules/maps/map-import.jobs"),
        import("~/server/db"),
      ]);
      return () => runQueuedMapImports(db);
    },
  },
  {
    // Daily email summary for users who chose the digest; does nothing unless EMAIL_* is set.
    name: "notification-email-digest",
    defaultSchedule: "7 8 * * *",
    lockName: "notification-email-digest",
    timeoutMs: 30 * MINUTE,
    modulePath: "~/lib/notifications/delivery/digest",
    exportName: "runNotificationEmailDigest",
    load: async () =>
      (await import("~/lib/notifications/delivery/digest")).runNotificationEmailDigest,
  },
  {
    // pg_dump to backups/ in the runner's cwd, keeping the newest 14.
    name: "db-backup",
    defaultSchedule: "17 3 * * *",
    lockName: "db-backup",
    timeoutMs: 60 * MINUTE,
    modulePath: "~/lib/system/db-backup",
    exportName: "runDatabaseBackup",
    load: async () => (await import("~/lib/system/db-backup")).runDatabaseBackup,
  },
  {
    // Prunes old user-action logs, log files and CronRun records.
    name: "log-retention",
    defaultSchedule: "41 4 * * *",
    lockName: "log-retention",
    timeoutMs: 15 * MINUTE,
    modulePath: "~/lib/system/log-retention",
    exportName: "runLogRetention",
    load: async () => (await import("~/lib/system/log-retention")).runLogRetention,
  },
  {
    // Erases accounts whose deletion request is past its 14-day grace (Privacy 5.2).
    name: "account-erasure",
    defaultSchedule: "17 5 * * *",
    lockName: "account-erasure",
    timeoutMs: 30 * MINUTE,
    modulePath: "~/server/orchestration/account-erasure-cron",
    exportName: "runAccountErasure",
    load: async () =>
      (await import("~/server/orchestration/account-erasure-cron")).runAccountErasure,
  },
];

/** `"*"` enables every job; unset or empty enables none. Names are comma-separated. */
export function resolveEnabledJobs(
  allowlist: string | undefined,
  jobs: readonly CronJobDefinition[] = CRON_JOBS
): { enabled: CronJobDefinition[]; unknown: string[] } {
  const names = (allowlist ?? "")
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name.length > 0);
  const known = new Set(jobs.map((job) => job.name));
  const enabled = names.includes("*") ? [...jobs] : jobs.filter((job) => names.includes(job.name));
  return { enabled, unknown: names.filter((name) => name !== "*" && !known.has(name)) };
}

/** The SystemConfig override when it is a valid pattern, otherwise the default. */
export function resolveSchedule(
  job: CronJobDefinition,
  overrides: ReadonlyMap<string, string>
): string {
  const override = job.scheduleConfigKey ? overrides.get(job.scheduleConfigKey)?.trim() : undefined;
  if (!override) return job.defaultSchedule;
  if (isValidCronPattern(override)) return override;
  console.warn(
    `[Cron] Ignoring invalid ${job.scheduleConfigKey} "${override}" for ${job.name}; using ${job.defaultSchedule}`
  );
  return job.defaultSchedule;
}

/** One-line log summary of a job's result, capped so a large result cannot flood the log. */
export function summarizeResult(result: CronJobResult): string {
  try {
    return JSON.stringify(result).slice(0, 300);
  } catch {
    return "[unserializable result]";
  }
}
