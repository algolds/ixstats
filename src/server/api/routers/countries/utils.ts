import type { Prisma, PrismaClient } from "@prisma/client";

/** Who owns a nation (their user id) and when they were warned for inactivity: never in a public read. */
export const OWNER_ONLY_COUNTRY_OMIT = { ownerUserId: true, inactivityNoticeAt: true } as const;

/**
 * A public country reference — id, slug or display name. Ids and slugs are globally unique; a name is
 * unique only within a realm (`@@unique([realmId, name])`), so it matches in `realmId` only (ruling E-p).
 * Query with `take: 3` and pick the row with `pickCountryRef`.
 */
export function countryRefWhere(ref: string, realmId: string): Prisma.CountryWhereInput {
  return { OR: [{ id: ref }, { slug: ref.toLowerCase() }, { name: ref, realmId }] };
}

/** The row a reference means when it matched several: an id beats a slug beats a name. */
export function pickCountryRef<T extends { id: string; slug: string | null }>(
  rows: readonly T[],
  ref: string
): T | null {
  const slug = ref.toLowerCase();
  return rows.find((r) => r.id === ref) ?? rows.find((r) => r.slug === slug) ?? rows[0] ?? null;
}

/** The id a public country reference means within `realmId`, or null (see `countryRefWhere`). */
export async function resolveCountryRefId(
  db: Pick<PrismaClient, "country">,
  ref: string,
  realmId: string
): Promise<string | null> {
  const rows = await db.country.findMany({
    where: countryRefWhere(ref, realmId),
    take: 3,
    select: { id: true, slug: true },
  });
  return pickCountryRef(rows, ref)?.id ?? null;
}

export {
  prepareBaseCountryData,
  getCountryComponentsStatsData,
} from "~/server/shared/country-helpers";

export function getGrowthRates(arr: any[], key: string): number[] {
  const rates: number[] = [];
  for (let i = 1; i < arr.length; i++) {
    const prev = arr[i - 1]![key];
    const curr = arr[i]![key];
    if (prev && curr && prev > 0) {
      rates.push((curr - prev) / prev);
    }
  }
  return rates;
}

export function mean(arr: number[]): number {
  return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;
}

export function stddev(arr: number[]): number {
  const avg = mean(arr);
  return Math.sqrt(mean(arr.map((v) => (v - avg) ** 2)));
}
