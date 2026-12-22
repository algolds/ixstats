"use client";

import React, { useState } from "react";
import { api, type RouterOutputs } from "~/trpc/react";
import { useNotify } from "~/hooks/useNotify";
import { Card, CardHeader, CardTitle, CardContent } from "~/components/ui/card";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Skeleton } from "~/components/ui/skeleton";
import { Switch } from "~/components/ui/switch";
import { SystemRestart as Loader2 } from "iconoir-react";

type VaultConfig = RouterOutputs["vault"]["adminGetVaultConfig"];

/** `className` leaves room for the unit shown inside the input. */
const NUMBER_FIELDS = [
  {
    key: "activeDailyCap",
    id: "cfg-active-cap",
    label: "Daily Cap (Active)",
    limits: { min: 1, max: 10000 },
    unit: "IxC",
    className: "pr-10",
  },
  {
    key: "socialDailyCap",
    id: "cfg-social-cap",
    label: "Daily Cap (Social)",
    limits: { min: 1, max: 10000 },
    unit: "IxC",
    className: "pr-10",
  },
  {
    key: "xpPerLevel",
    id: "cfg-xp",
    label: "XP per Level",
    limits: { min: 100, max: 100000 },
    unit: "XP",
    className: "pr-12",
  },
  {
    key: "premiumMultiplier",
    id: "cfg-premium",
    label: "Premium multiplier",
    limits: { min: 0.1, max: 10, step: 0.1 },
    unit: "x",
    className: "pr-8",
  },
] as const;

const SWITCH_FIELDS = [
  {
    key: "isEarningEnabled",
    label: "Enable earning",
    description: "Enables user active & social credits.",
  },
  {
    key: "isStoreEnabled",
    label: "Enable store",
    description: "Allows buying dynamic storefront cosmetics.",
  },
  {
    key: "isPacksEnabled",
    label: "Enable card packs",
    description: "Enables pack purchases & award mutations.",
  },
  {
    key: "isTradingEnabled",
    label: "Enable P2P Trading",
    description: "Allows player card negotiation trades.",
  },
  {
    key: "isAuctionsEnabled",
    label: "Enable P2P Auctions",
    description: "Enables card listings and active bidding.",
  },
  {
    key: "isExchangeEnabled",
    label: "Enable the Exchange",
    description: "Sovereign conversion, companies and contracts. MyClub spending is not affected.",
  },
  {
    key: "isMaintenanceMode",
    label: "Maintenance mode",
    description: "Blocks all write operations globally.",
  },
  {
    key: "exemptStaffFromLimit",
    label: "Exempt staff",
    description: "Exempt role levels 20 & lower from capacity limit.",
  },
] as const;

/** The Vault's live settings. No form until they have loaded, so a save can never put a default over them. */
export function VaultSystemConfig() {
  const notify = useNotify();
  const utils = api.useUtils();
  const { data: saved, error } = api.vault.adminGetVaultConfig.useQuery();
  // Only the settings changed here
  const [draft, setDraft] = useState<Partial<VaultConfig>>({});
  const configForm = saved && { ...saved, ...draft };

  const saveConfigMutation = api.vault.adminSaveVaultConfig.useMutation({
    onSuccess: async (data) => {
      await utils.vault.adminGetVaultConfig.invalidate();
      setDraft({});
      notify.success("Success", data.message || "Vault configuration saved");
    },
    onError: (e) => {
      notify.error("Error", e.message || "Failed to save vault configuration");
    },
  });

  const handleSaveConfig = (e: React.FormEvent) => {
    e.preventDefault();
    if (configForm) saveConfigMutation.mutate(configForm);
  };

  return (
    <div className="space-y-6">
      <Card className="flex flex-col gap-6 py-6">
        <CardHeader className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="text-label text-title-3">Vault config</CardTitle>
            <p className="text-label-secondary text-footnote mt-0.5">
              Updates take effect immediately on active gameplay caps and credit generation.
            </p>
          </div>
        </CardHeader>
        <CardContent>
          {error && !configForm ? (
            <p className="text-label-secondary text-footnote">
              Vault settings could not be loaded: {error.message}
            </p>
          ) : !configForm ? (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              {[...Array(4)].map((_, i) => (
                <Skeleton key={i} className="rounded-control h-20 w-full" />
              ))}
            </div>
          ) : (
            <form onSubmit={handleSaveConfig} className="space-y-4">
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                {NUMBER_FIELDS.map((f) => (
                  <div key={f.key} className="space-y-2">
                    <Label htmlFor={f.id} className="text-label">
                      {f.label}
                    </Label>
                    <div className="relative">
                      <Input
                        id={f.id}
                        type="number"
                        {...f.limits}
                        value={configForm[f.key]}
                        onChange={(e) =>
                          setDraft((prev) => ({ ...prev, [f.key]: Number(e.target.value) }))
                        }
                        className={`${f.className} font-mono`}
                      />
                      <span className="text-label-secondary text-footnote absolute top-1/2 right-3 -translate-y-1/2">
                        {f.unit}
                      </span>
                    </div>
                  </div>
                ))}
              </div>

              <div className="border-separator border-t pt-4">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                  {SWITCH_FIELDS.map((f) => (
                    <div
                      key={f.key}
                      className="border-separator bg-fill-4 rounded-control flex items-center justify-between border p-4"
                    >
                      <div
                        className={`flex flex-col ${f.key === "isExchangeEnabled" ? "gap-1" : "gap-0.5"}`}
                      >
                        <span
                          className={`${f.key === "isMaintenanceMode" ? "text-destructive" : "text-label"} text-caption`}
                        >
                          {f.label}
                        </span>
                        <span className="text-label-secondary text-footnote">{f.description}</span>
                      </div>
                      <Switch
                        checked={configForm[f.key]}
                        onCheckedChange={(val) => setDraft((prev) => ({ ...prev, [f.key]: val }))}
                      />
                    </div>
                  ))}
                </div>
              </div>

              <div className="border-separator flex justify-end border-t pt-4">
                <Button type="submit" disabled={saveConfigMutation.isPending} size="sm">
                  {saveConfigMutation.isPending ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      Saving...
                    </>
                  ) : (
                    "Save Constants"
                  )}
                </Button>
              </div>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
