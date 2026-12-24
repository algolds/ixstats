"use client";

import React, { createContext, useContext, useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { useAuth } from "@clerk/nextjs";
import { api } from "~/trpc/react";
import { focusRing } from "~/components/ui/button";
import { cn } from "~/lib/utils/cn";
import { useCardSheetOpen } from "~/hooks/useCardSheet";
import { hasAutoOpenedToday, markAutoOpenedToday } from "./daily-reward/daily-reward-utils";

/** Loaded when it first opens: it brings the card faces, and this provider is on every page. */
const DailyRewardDialog = dynamic(
  () => import("./daily-reward/DailyRewardDialog").then((m) => m.DailyRewardDialog),
  { ssr: false }
);

interface DailyRewardContextValue {
  open: () => void;
}

const DailyRewardContext = createContext<DailyRewardContextValue | null>(null);

function useDailyRewardContext(): DailyRewardContextValue {
  const ctx = useContext(DailyRewardContext);
  if (!ctx) throw new Error("useDailyReward must be used inside <DailyRewardProvider>");
  return ctx;
}

/** Opens the daily reward dialog from anywhere under the provider (the sidebar row, page content). */
export function useDailyReward(): { open: () => void } {
  const { open } = useDailyRewardContext();
  return { open };
}

/** Opens the dialog at most once per user per UTC day. Chromeless routes leave it out and do not spend it. */
function DailyRewardAutoOpen({ userId, open }: { userId: string; open: () => void }) {
  const { data: balanceData } = api.vault.getBalance.useQuery(undefined);
  const canClaim = balanceData?.canClaimDailyBonus ?? false;
  const sheetOpen = useCardSheetOpen();

  useEffect(() => {
    if (sheetOpen || !canClaim || hasAutoOpenedToday(userId)) return;
    markAutoOpenedToday(userId);
    open();
  }, [sheetOpen, userId, canClaim, open]);

  return null;
}

export function DailyRewardProvider({
  children,
  autoOpen = true,
}: {
  children: React.ReactNode;
  /** Open the dialog by itself once a day when a reward is claimable. */
  autoOpen?: boolean;
}) {
  const { userId } = useAuth();
  // Null until it first opens, and kept after that so it can animate out
  const [isOpen, setIsOpen] = useState<boolean | null>(null);
  const open = () => setIsOpen(true);

  return (
    <DailyRewardContext.Provider value={{ open }}>
      {children}
      {userId && autoOpen && <DailyRewardAutoOpen userId={userId} open={open} />}
      {userId && isOpen !== null && <DailyRewardDialog isOpen={isOpen} setIsOpen={setIsOpen} />}
    </DailyRewardContext.Provider>
  );
}

/** Compact inline `facet-gold` pill rendered inside `SidebarVaultCard` only while today's reward is claimable. */
export function DailyRewardInlinePill() {
  const { userId } = useAuth();
  const { open } = useDailyRewardContext();
  const { data: balanceData, isLoading } = api.vault.getBalance.useQuery(undefined, {
    enabled: !!userId,
  });

  if (!userId || isLoading || !balanceData?.canClaimDailyBonus) return null;

  return (
    <button
      type="button"
      onClick={open}
      data-slot="daily-reward-pill"
      aria-label="Claim daily reward"
      className={cn(
        focusRing,
        "facet-gold text-caption inline-flex h-6 shrink-0 cursor-pointer items-center rounded-full px-2.5 font-semibold whitespace-nowrap transition-opacity hover:opacity-90"
      )}
    >
      Claim
    </button>
  );
}
