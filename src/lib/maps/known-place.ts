/** A nation's continent or region worth showing: null for a blank or "Unknown" one. */
export function knownPlace(value: string | null | undefined): string | null {
  const place = value?.trim();
  return place && place.toLowerCase() !== "unknown" ? place : null;
}
