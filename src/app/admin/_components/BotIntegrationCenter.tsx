"use client";

import { usePageTitle } from "~/hooks/usePageTitle";
import { PageHeader } from "~/components/shell/PageHeader";
import { SystemCronScheduleWidget } from "./SystemCronScheduleWidget";
import { BotControlCard } from "./platform/BotControlCard";
import { Cpu } from "iconoir-react";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "~/components/ui/tabs";
import { LorewardsBotSection } from "./platform/LorewardsBotSection";

export function BotIntegrationCenter() {
  usePageTitle({ title: "Admin - Bot Settings" });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Bot settings"
        subtitle="Discord bot sync, rate limits, override caches and cron schedules."
      />

      <Tabs defaultValue="general" className="w-full">
        <TabsList className="bg-fill-3 rounded-row mb-4 flex w-full flex-wrap justify-start gap-1 p-1">
          <TabsTrigger
            value="general"
            className="rounded-control text-caption flex items-center gap-2 px-3 py-2"
          >
            <Cpu className="h-3.5 w-3.5" />
            General controls & crons
          </TabsTrigger>
          <TabsTrigger
            value="lorewards"
            className="rounded-control text-caption flex items-center gap-2 px-3 py-2"
          >
            Lorewards bot
          </TabsTrigger>
        </TabsList>
        <TabsContent value="general" className="mt-6 space-y-6">
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
            <BotControlCard />

            <SystemCronScheduleWidget />
          </div>
        </TabsContent>
        <TabsContent value="lorewards" className="mt-6">
          <LorewardsBotSection />
        </TabsContent>
      </Tabs>
    </div>
  );
}
