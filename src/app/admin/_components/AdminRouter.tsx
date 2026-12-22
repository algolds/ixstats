"use client";
// Central pushState single-page router: SECTIONS maps each /admin/<section> to its panel

import type { ComponentType } from "react";
import dynamic from "next/dynamic";
import { LiveAdminDashboard } from "./LiveAdminDashboard";
import { BotIntegrationCenter } from "./BotIntegrationCenter";
import { NotificationsAdmin } from "./NotificationsAdmin";
import { UserRolesPanel } from "../user-roles/UserRolesPanel";
import { UsersPanel } from "../users/UsersPanel";
import type { AdminSection } from "./admin-sections";
import { StashSettingsContent } from "./StashSettingsContent";
import { ThinkPagesSettingsContent } from "./ThinkPagesSettingsContent";

import { PageHeader } from "~/components/shell/PageHeader";
import { useAdminNavigation } from "./AdminNavigationContext";
import { Skeleton } from "~/components/ui/skeleton";

// Loader wireframe
const Loader = () => (
  <div className="space-y-6">
    <Skeleton className="rounded-card h-32 w-full" />
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {Array.from({ length: 4 }).map((_, i) => (
        <Skeleton key={i} className="rounded-row h-24" />
      ))}
    </div>
    <Skeleton className="rounded-card h-96 w-full" />
  </div>
);

/** A panel in its own chunk, loaded when its section opens. */
const panel = <P extends object>(load: () => Promise<ComponentType<P>>) =>
  dynamic(load, { loading: Loader, ssr: false });

const PlatformSettingsPanel = panel(() =>
  import("../platform/PlatformSettingsPanel").then((m) => m.PlatformSettingsPanel)
);
const RealmsPanel = panel(() => import("../realms/RealmsPanel").then((m) => m.RealmsPanel));
const CalculationEditor = panel(() =>
  import("../calculations/CalculationEditor").then((m) => m.CalculationEditor)
);

function Calculations() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Calculation formula editor"
        subtitle="Edit world-sim economic equations and projection formulas."
      />
      <CalculationEditor />
    </div>
  );
}

const SECTIONS: Record<AdminSection, ComponentType> = {
  // Platform and systems
  platform: () => <PlatformSettingsPanel />,
  "autosave-monitor": () => <PlatformSettingsPanel defaultTab="autosave" />,
  countries: panel(() =>
    import("../countries/CountriesAdminPanel").then((m) => m.CountriesAdminPanel)
  ),
  bot: BotIntegrationCenter,
  notifications: NotificationsAdmin,
  stash: StashSettingsContent,
  thinkpages: ThinkPagesSettingsContent,
  blurbs: panel(() => import("../blurbs/BlurbsPanel").then((m) => m.default)),

  // World and simulation
  storyteller: panel(() => import("../storyteller/StorytellerPanel").then((m) => m.default)),
  realms: () => <RealmsPanel defaultTab="realms" />,
  maps: panel(() => import("../maps/_components/atlas/AtlasPanel").then((m) => m.AtlasPanel)),
  cards: panel(() => import("../cards/CardsPanel").then((m) => m.default)),
  vault: panel(() => import("../vault/VaultPanel").then((m) => m.default)),
  achievements: panel(() =>
    import("../achievements/AchievementsPanel").then((m) => m.AchievementsPanel)
  ),
  "reference-data": panel(() =>
    import("../reference-data/ReferenceDataPanel").then((m) => m.default)
  ),
  "national-issues": panel(() =>
    import("../national-issues/NationalIssuesPanel").then((m) => m.default)
  ),
  calculations: Calculations,
  "rings-audit": panel(() =>
    import("../rings-audit/RingsAuditPanel").then((m) => m.RingsAuditPanel)
  ),

  // Users and security
  users: UsersPanel,
  "user-roles": UserRolesPanel,
  membership: panel(() => import("../membership/MembershipPanel").then((m) => m.MembershipPanel)),
  logs: panel(() => import("../logs/LogsPanel").then((m) => m.default)),

  // Simulation catalogs
  "diplomatic-options": panel(() =>
    import("../diplomatic-options/DiplomaticOptionsPanel").then((m) => m.DiplomaticOptionsPanel)
  ),
  "diplomatic-scenarios": panel(() =>
    import("../diplomatic-scenarios/DiplomaticScenariosPanel").then(
      (m) => m.DiplomaticScenariosPanel
    )
  ),
  "military-equipment": panel(() =>
    import("../military-equipment/MilitaryEquipmentPanel").then((m) => m.MilitaryEquipmentPanel)
  ),
  "economic-archetypes": panel(() =>
    import("../economic-archetypes/EconomicArchetypesPanel").then((m) => m.EconomicArchetypesPanel)
  ),
  "intelligence-templates": panel(() =>
    import("../intelligence-templates/IntelligenceTemplatesPanel").then(
      (m) => m.IntelligenceTemplatesPanel
    )
  ),
  "npc-personalities": panel(() =>
    import("../npc-personalities/NPCPersonalitiesPanel").then((m) => m.NPCPersonalitiesPanel)
  ),
  "economic-components": panel(() =>
    import("../economic-components/EconomicComponentsPanel").then((m) => m.EconomicComponentsPanel)
  ),
  "government-components": panel(() =>
    import("../government-components/GovernmentComponentsPanel").then(
      (m) => m.GovernmentComponentsPanel
    )
  ),

  // WikiOS
  "wikios-settings": panel(() =>
    import("../wikios-settings/WikiOSSettingsPanel").then((m) => m.WikiOSSettingsPanel)
  ),
  iiwiki: panel(() => import("../iiwiki/IiwikiAdminPanel").then((m) => m.IiwikiAdminPanel)),
  lorescanner: panel(() =>
    import("../lorescanner/LoreScannerPanel").then((m) => m.LoreScannerPanel)
  ),
  "image-repo": panel(() => import("../image-repo/ImageRepoPanel").then((m) => m.ImageRepoPanel)),

  // Labs
  myleague: panel(() => import("../myleague/MyLeagueAdminPanel").then((m) => m.default)),
  onoma: panel(() => import("./OnomaAdminPanel").then((m) => m.OnomaAdminPanel)),
  "facet-lab": panel(() => import("../facet-materials-lab/FacetLabPanel").then((m) => m.default)),
  polls: panel(() => import("../polls/PollsPanel").then((m) => m.default)),
};

const isAdminSection = (section: string): section is AdminSection =>
  Object.hasOwn(SECTIONS, section);

export function AdminRouter() {
  const { activeSection, onNavigate } = useAdminNavigation();
  if (!isAdminSection(activeSection)) return <LiveAdminDashboard onNavigate={onNavigate} />;
  const Section = SECTIONS[activeSection];
  return <Section />;
}
