"use client";

import React, { createContext, useCallback, useContext, useMemo, useState } from "react";
import { useAuth } from "@clerk/nextjs";
import { api } from "~/trpc/react";
import { focusRing } from "~/components/ui/button";
import { cn } from "~/lib/utils/cn";
import { DailyRewardDialog } from "./daily-reward/DailyRewardDialog";

interface DailyRewardContextValue {
  open: () => void;
  isOpen: boolean;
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

export function DailyRewardProvider({
  children,
  autoOpen = true,
}: {
  children: React.ReactNode;
  /** Open the dialog by itself once a day when a reward is claimable. */
  autoOpen?: boolean;
}) {
  const { userId } = useAuth();
  const [isOpen, setIsOpen] = useState(false);
  const open = useCallback(() => setIsOpen(true), []);
  const value = useMemo(() => ({ open, isOpen }), [open, isOpen]);

  return (
    <DailyRewardContext.Provider value={value}>
      {children}
      {userId && (
        <DailyRewardDialog
          userId={userId}
          isOpen={isOpen}
          setIsOpen={setIsOpen}
          autoOpen={autoOpen}
        />
      )}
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
