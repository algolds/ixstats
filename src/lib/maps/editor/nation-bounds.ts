import type { Prisma } from "@prisma/client";

/**
 * A nation's stored `boundingBox` ([minLng, minLat, maxLng, maxLat]) as bounds MapLibre can fit, or null when it is
 * missing or malformed. A box drawn across ±180 (west edge east of the east edge) is unwrapped past 180.
 */
export function nationFitBounds(
  box: Prisma.JsonValue | null | undefined
): [number, number, number, number] | null {
  if (!Array.isArray(box) || box.length !== 4) return null;
  const nums = box.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  if (nums.length !== 4) return null;
  const [w, s, e, n] = nums as [number, number, number, number];
  return [w, s, e < w ? e + 360 : e, n];
}
