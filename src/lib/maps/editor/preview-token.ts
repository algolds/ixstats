/**
 * Active read-only draft preview token (from `/maps?realm=<draftSlug>&preview=<token>`).
 * Sent as `x-map-preview-token` on tRPC requests and `?preview=` on `/api/map-layers` fetches.
 */
let token: string | null = null;

export const currentMapPreviewToken = (): string | null => token;

export function setMapPreviewToken(next: string | null): void {
  token = next && next.trim().length > 0 ? next.trim() : null;
}
