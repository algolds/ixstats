/**
 * Statecraft Calendar — the upcoming-events feed.
 *
 * One pure function, fed by data the caller already has (elections, issue
 * deadlines, the legislative term). The MyCountry hero calendar and the Halo
 * (Dynamic Island) clock both render the SAME feed — glance + dwell, one source.
 * See plans/statecraft-stage1.md.
 *
 * Pure on purpose: no React, no tRPC, no IxTime import — caller passes `nowIxTime`.
 * That keeps it testable and reusable from both a client component and a server query.
 */

/** Fine-grained countdown for a live pill, e.g. "2d 4h" / "6h 12m" / "45m" / "now". */
export function formatIxCountdown(targetIxTime: number, nowIxTime: number): string {
  let s = Math.floor((targetIxTime - nowIxTime) / 1000);
  if (s <= 0) return "now";
  const d = Math.floor(s / 86400);
  s -= d * 86400;
  const h = Math.floor(s / 3600);
  s -= h * 3600;
  const m = Math.floor(s / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}
