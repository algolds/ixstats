import type { api } from "~/trpc/react";

/**
 * Refreshes the map views that depend on geometry/linkage data, after a write that moved the map version. Markers and
 * detail are keyed by the version, so they are only marked stale: the version refetch moves their key and they load
 * once, at the new version.
 */
export function invalidateMapViews(utils: ReturnType<typeof api.useUtils>, { list = false } = {}) {
  if (list) utils.geoCore.listCountries.invalidate();
  // the new map version names new layer URLs, so the layers download again
  utils.realms.map.version.invalidate();
  utils.geoCore.getMapBundleMarkers.invalidate(undefined, { refetchType: "none" });
  utils.geoCore.getMapBundleDetail.invalidate(undefined, { refetchType: "none" });
}

export const notifySuccess = (title: string) =>
  ({ title, type: "success", priority: "low" }) as const;
export const notifyFailure = (title: string, message?: string) =>
  ({ title, message, type: "error", priority: "high" }) as const;
