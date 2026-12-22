"use client";

import { usePageTitle } from "~/hooks/usePageTitle";
import { AtomicComponentManager } from "~/components/admin/atomic-components/AtomicComponentManager";

export function EconomicComponentsPanel() {
  usePageTitle({ title: "Admin - Economic Components" });
  return <AtomicComponentManager domain="economy" />;
}
