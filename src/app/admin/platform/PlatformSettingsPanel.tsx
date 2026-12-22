"use client";
// Unified General Settings & Platform Control Panel

import { useState } from "react";
import { usePageTitle } from "~/hooks/usePageTitle";
import { PageHeader } from "~/components/shell/PageHeader";
import { NavigationSettings } from "../_components/NavigationSettings";
import { IxTimeVisualizer } from "../_components/IxTimeVisualizer";
import { SystemValidationDashboard } from "../_components/SystemValidationDashboard";
import { DatabaseExplorer } from "../_components/DatabaseExplorer";
import { AutosaveMonitoringDashboard } from "../_components/AutosaveMonitoringDashboard";
import { api } from "~/trpc/react";
import {
  Clock,
  StatUp as TrendingUp,
  Heart as HeartPulse,
  Navigator as Navigation,
  Database,
  Activity,
} from "iconoir-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "~/components/ui/tabs";

import { TimeControlCard } from "../_components/platform/TimeControlCard";
import { EconomicControlCard } from "../_components/platform/EconomicControlCard";
import { CalculationLogsCard } from "../_components/platform/CalculationLogsCard";
import { DataImportCard } from "../_components/platform/DataImportCard";

interface PlatformSettingsPanelProps {
  defaultTab?: string;
}

export function PlatformSettingsPanel({ defaultTab = "general" }: PlatformSettingsPanelProps) {
  usePageTitle({ title: "Admin - General Settings" });

  const {
    data: calculationLogs,
    isLoading: logsLoading,
    error: logsError,
  } = api.admin.getCalculationLogs.useQuery({ limit: 10 });

  const [activeTab, setActiveTab] = useState(defaultTab);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Platform settings"
        subtitle="Engine parameters, time overrides, autosave telemetry and diagnostics."
      />

      <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
        <TabsList className="bg-fill-3 rounded-row flex w-full flex-wrap justify-start gap-1 p-1">
          <TabsTrigger value="general" className="text-caption flex items-center gap-2">
            <TrendingUp className="text-green h-4 w-4" />
            Economic controls
          </TabsTrigger>
          <TabsTrigger value="autosave" className="text-caption flex items-center gap-2">
            <Activity className="text-green h-4 w-4" />
            Autosave monitor
          </TabsTrigger>
          <TabsTrigger value="time" className="text-caption flex items-center gap-2">
            <Clock className="text-blue h-4 w-4" />
            Time override
          </TabsTrigger>
          <TabsTrigger value="system-health" className="text-caption flex items-center gap-2">
            <HeartPulse className="text-red h-4 w-4" />
            System diagnostics
          </TabsTrigger>
          <TabsTrigger value="navigation" className="text-caption flex items-center gap-2">
            <Navigation className="text-teal h-4 w-4" />
            Navigation controls
          </TabsTrigger>
          <TabsTrigger value="database" className="text-caption flex items-center gap-2">
            <Database className="text-indigo h-4 w-4" />
            Database explorer
          </TabsTrigger>
        </TabsList>

        <TabsContent value="general" className="mt-6 space-y-6 focus-visible:outline-none">
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
            <EconomicControlCard />

            <DataImportCard />
          </div>

          <CalculationLogsCard
            logs={calculationLogs}
            isLoading={logsLoading}
            error={logsError?.message}
          />
        </TabsContent>

        <TabsContent value="autosave" className="mt-6 space-y-6 focus-visible:outline-none">
          <AutosaveMonitoringDashboard />
        </TabsContent>

        <TabsContent value="time" className="mt-6 space-y-6 focus-visible:outline-none">
          <TimeControlCard />
          <IxTimeVisualizer />
        </TabsContent>

        <TabsContent value="system-health" className="mt-6 space-y-6 focus-visible:outline-none">
          <SystemValidationDashboard />
        </TabsContent>

        <TabsContent value="navigation" className="mt-6 space-y-6 focus-visible:outline-none">
          <NavigationSettings />
        </TabsContent>

        <TabsContent value="database" className="mt-6 space-y-6 focus-visible:outline-none">
          <DatabaseExplorer />
        </TabsContent>
      </Tabs>
    </div>
  );
}
