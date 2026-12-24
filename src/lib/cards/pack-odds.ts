/**
 * A pack's odds per rarity, as stored on CardPack (percent per card), and the bounds the pack editor and the server
 * share. Odds are shown in the store, so they add up to 100. Client-safe.
 */
import type { CardRarity, CardType } from "@prisma/client";
import * as z from "zod";
import { RARITY_LABEL } from "~/lib/cards/face/labels";

/** Each rarity, lowest first, with its CardPack odds column. */
export const PACK_ODDS_FIELDS = [
  ["COMMON", "commonOdds"],
  ["UNCOMMON", "uncommonOdds"],
  ["RARE", "rareOdds"],
  ["ULTRA_RARE", "ultraRareOdds"],
  ["EPIC", "epicOdds"],
  ["LEGENDARY", "legendaryOdds"],
] as const;

export type PackOddsField = (typeof PACK_ODDS_FIELDS)[number][1];
export type PackOdds = Record<PackOddsField, number>;

/** A new pack's odds: the CardPack column defaults. */
export const DEFAULT_PACK_ODDS: Readonly<PackOdds> = {
  commonOdds: 65,
  uncommonOdds: 25,
  rareOdds: 7,
  ultraRareOdds: 2,
  epicOdds: 0.9,
  legendaryOdds: 0.1,
};

export const PACK_MAX_PRICE = 1_000_000;
export const PACK_MAX_CARDS = 20;
/** The most a pack's total stock or per-player limit can be (well inside the int4 columns). */
export const PACK_MAX_LIMIT = 1_000_000;
/** The card types a pack can draw: Special and Trophy cards never drop from packs. */
export const PACK_CARD_TYPES: readonly CardType[] = ["LORE", "NATION", "NS"];

export function packOddsTotal(odds: PackOdds): number {
  return PACK_ODDS_FIELDS.reduce((sum, [, field]) => sum + odds[field], 0);
}

/** One rarity's line in a pack's odds table. */
export interface PackOddsRow {
  rarity: CardRarity;
  label: string;
  /** Chance per card, 0 to 100. */
  percent: number;
}

/** Each rarity's share of 100 (stored odds need not add up), rarest last; rarities the pack never gives are left out. */
export function packOddsRows(pack: PackOdds): PackOddsRow[] {
  const weights = PACK_ODDS_FIELDS.map(([rarity, field]) => ({
    rarity,
    weight: Math.max(0, pack[field]),
  }));
  const total = weights.reduce((sum, w) => sum + w.weight, 0);
  if (total <= 0) return [];
  return weights
    .filter((w) => w.weight > 0)
    .map((w) => ({
      rarity: w.rarity,
      label: RARITY_LABEL[w.rarity],
      percent: (w.weight / total) * 100,
    }));
}

/** "65%", "2.5%", "0.1%", "under 0.1%". */
export function formatOdds(percent: number): string {
  if (percent < 0.1) return "under 0.1%";
  const rounded = percent >= 10 ? Math.round(percent) : Math.round(percent * 10) / 10;
  return `${rounded}%`;
}

/** Cards of each rarity in a pack's pool. */
export type TierCounts = Readonly<Partial<Record<CardRarity, number>>>;

/**
 * The rarities a pack promises but cannot give: odds above 0, or its guarantee, with no card in the pool. A pack with
 * any is not sold, put on sale or opened (owner decision, 2026-10-17: a pack never undercuts its shown odds).
 */
export function undeliverableRarities(
  odds: PackOdds,
  guaranteed: CardRarity | null,
  counts: TierCounts
): CardRarity[] {
  return PACK_ODDS_FIELDS.flatMap(([rarity, field]) =>
    (odds[field] > 0 || rarity === guaranteed) && (counts[rarity] ?? 0) === 0 ? [rarity] : []
  );
}

/** "Epic and Legendary", for the refusals; the admin passes its own sentence-case labels. */
export function rarityList(
  rarities: readonly CardRarity[],
  labels: Readonly<Record<CardRarity, string>> = RARITY_LABEL
): string {
  const names = rarities.map((rarity) => labels[rarity]);
  return names.length > 1
    ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`
    : (names[0] ?? "");
}

/** True when the odds add up to 100, within float rounding. */
export function oddsAddUp(odds: PackOdds): boolean {
  return Math.abs(packOddsTotal(odds) - 100) <= 0.01;
}

const percent = z.number().min(0).max(100);

export const PackOddsSchema = z
  .object({
    commonOdds: percent,
    uncommonOdds: percent,
    rareOdds: percent,
    ultraRareOdds: percent,
    epicOdds: percent,
    legendaryOdds: percent,
  })
  .refine(oddsAddUp, { message: "The odds must add up to 100%" });
