import * as z from "zod";
import { createTRPCRouter, cachedStaticProcedure } from "~/server/api/trpc";
import { rateLimiter } from "~/lib/cache";
import { serverFlagResolver } from "~/lib/flags/server";
import { normalizeFlagUrl } from "~/lib/flags/normalization";
import { realmScopeInput, realmWhere } from "~/server/api/trpc/realm-scope";

/** Names one request may send to the outside resolver: more than every real country. */
const MAX_LOOKUPS = 300;

const mayLookUpFlags = async (clientId: string | undefined) =>
  (
    await rateLimiter.check(clientId ?? "anonymous", "country_flag", {
      maxRequests: 120,
      windowMs: 60_000,
    })
  ).success;

export const flagsProcedures = createTRPCRouter({
  resolveBatch: cachedStaticProcedure
    .input(
      realmScopeInput.extend({
        countryNames: z.array(z.string().max(200)).max(1000),
        fallbackPolicy: z.enum(["commons-only", "fictional-wiki"]).optional(),
      })
    )
    .query(async ({ ctx, input }) => {
      const result: Record<string, string | null> = {};
      const missingNames: string[] = [];

      // 1. Check database for known country flags. Names are unique per realm only.
      if (input.countryNames.length > 0) {
        const dbCountries = await ctx.db.country.findMany({
          where: {
            name: { in: input.countryNames },
            ...(await realmWhere(ctx, input.realm)),
          },
          select: {
            name: true,
            flag: true,
          },
        });

        const dbMap = new Map<string, string | null>();
        for (const c of dbCountries) {
          dbMap.set(c.name.toLowerCase(), c.flag);
          dbMap.set(c.name, c.flag);
        }

        for (const name of input.countryNames) {
          const dbFlag = dbMap.get(name) ?? dbMap.get(name.toLowerCase());
          const normalized = normalizeFlagUrl(dbFlag);
          if (normalized) {
            result[name] = normalized;
          } else {
            missingNames.push(name);
          }
        }
      }

      // 2. Delegate any unlinked or missing country flags to serverFlagResolver
      // (a name it has not seen costs a lookup on Wikimedia Commons, so these are counted per client)
      if (missingNames.length > 0 && (await mayLookUpFlags(ctx.rateLimitIdentifier))) {
        const map = await serverFlagResolver.resolveBatch(missingNames.slice(0, MAX_LOOKUPS), {
          fallbackPolicy: input.fallbackPolicy,
        });
        for (const [name, res] of map.entries()) {
          result[name] = res.isPlaceholder ? null : res.flagUrl;
        }
      }

      return result;
    }),
});
