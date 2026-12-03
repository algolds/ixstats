/**
 * The analysis sheets' figure helpers. A fiscal or social figure stored as 0 or missing was never recorded, so it
 * reads "–", never a made-up 0.
 */
import { formatCompactCurrency } from "~/lib/utils/format-utils";

/** The figure when recorded (finite and non-zero), else null. */
export function recorded(value: number | null | undefined): number | null {
  return value != null && Number.isFinite(value) && value !== 0 ? value : null;
}

/** A money amount as text: "$17.7T", "$412B", or "–" when not recorded. */
export const money = (amount: number | null | undefined) =>
  formatCompactCurrency(recorded(amount), "–");

/** A percent as text with the given precision, or "–" when not recorded. */
export function percent(value: number | null | undefined, digits = 1): string {
  const v = recorded(value);
  return v == null ? "–" : `${v.toFixed(digits)}%`;
}

/** A money amount for a StatCard, scaled to T, B or M so trillions never read as "17,700.0B". */
export function moneyScale(amount: number | null | undefined): {
  value: number | null;
  suffix: string;
} {
  const v = recorded(amount);
  if (v == null) return { value: null, suffix: "" };
  const abs = Math.abs(v);
  const [div, suffix] =
    abs >= 1e12 ? [1e12, "T"] : abs >= 1e9 ? [1e9, "B"] : abs >= 1e6 ? [1e6, "M"] : [1, ""];
  return { value: v / div, suffix: suffix ? ` ${suffix}` : "" };
}
