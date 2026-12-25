import type { api } from "~/trpc/react";

/** After a nation's routes changed: its own routes, the world's and the totals are read again. */
export function refetchRoutes({ transport }: ReturnType<typeof api.useUtils>) {
  void transport.getCountryRoutes.invalidate();
  void transport.getAllRoutesGeoJSON.invalidate();
  void transport.getTransportStats.invalidate();
}
