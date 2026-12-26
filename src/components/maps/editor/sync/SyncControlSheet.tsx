"use client";

import { useState } from "react";
import { Check, Download, RefreshDouble, WarningTriangle } from "iconoir-react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { FacetList, FacetRow } from "~/components/ui/facet-list";
import { SegmentedControl } from "~/components/ui/segmented-control";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "~/components/ui/sheet";
import { useNotify } from "~/hooks/useNotify";
import { withBasePath } from "~/lib/base-path";
import {
  MAP_FOUNDER_ONLY_POWERS,
  MAP_GRANULAR_POWERS,
  MAP_POWER_LABELS,
} from "~/lib/realms/realm-region";
import type { MapFactsSource } from "~/lib/maps/realm-map-settings";
import { api, type RouterOutputs } from "~/trpc/react";
import { PermissionTip } from "../inspector/PermissionTip";

type WikiSummary = RouterOutputs["geoEditor"]["autoSyncWikiLinks"];

export type SyncSheetTab = "facts" | "wiki" | "export";

interface SyncControlSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialTab: SyncSheetTab;
  realm: string | undefined;
}

const TABS = [
  { value: "facts", label: "Nation facts" },
  { value: "wiki", label: "Wiki links" },
  { value: "export", label: "Export & permissions" },
] as const;

const SOURCE_OPTIONS = [
  { value: "map", label: "Measured from the map" },
  { value: "player", label: "Stated by players" },
] as const;

function SyncControlBody({
  initialTab,
  realm,
}: {
  initialTab: SyncSheetTab;
  realm: string | undefined;
}) {
  const notify = useNotify();
  const utils = api.useUtils();
  const [tab, setTab] = useState<SyncSheetTab>(initialTab);
  const [wikiSummary, setWikiSummary] = useState<WikiSummary | null>(null);

  const { data: overview } = api.geoEditor.realmSyncOverview.useQuery({ realm });
  const { data: exportInfo } = api.geoEditor.wholeMapExportSummary.useQuery(
    { realm },
    { enabled: tab === "export" }
  );

  const setSource = api.geoEditor.updateRealmFactsSource.useMutation({
    onSuccess: (res) => {
      notify.success(
        res.factsSource === "map"
          ? "Facts are now measured from the map"
          : "Facts are now stated by players"
      );
      void utils.geoEditor.realmSyncOverview.invalidate();
    },
    onError: (err) => notify.error("Could not change the facts source", err.message),
  });

  const applyFacts = api.geoEditor.applyMeasuredFacts.useMutation({
    onSuccess: (res) => {
      notify.success(`Updated ${res.updated} nation${res.updated === 1 ? "" : "s"}`);
      void utils.geoEditor.realmSyncOverview.invalidate();
    },
    onError: (err) => notify.error("Could not update the facts", err.message),
  });

  const syncWiki = api.geoEditor.autoSyncWikiLinks.useMutation({
    onSuccess: (res) => {
      setWikiSummary(res);
      notify.success("Wiki links checked");
    },
    onError: (err) => notify.error("Could not check the wiki links", err.message),
  });

  const factsSource: MapFactsSource = overview?.factsSource ?? "player";
  const canApplyFacts = Boolean(overview?.isFounder || (factsSource === "map" && overview?.canEdit));
  const founderOnly = !!overview && !overview.isFounder && "Founder only";
  const mismatches = overview?.allMismatches ?? [];
  const realmSlug = overview?.realmSlug ?? realm ?? "ixnay";
  const exportUrl = withBasePath(
    exportInfo?.downloadPath ?? `/api/map-render/${encodeURIComponent(realmSlug)}/export.geojson`
  );

  return (
    <div className="space-y-4">
      <SegmentedControl
        aria-label="Sync and control section"
        size="sm"
        options={TABS}
        value={tab}
        onValueChange={setTab}
      />

      {tab === "facts" && (
        <div className="space-y-4">
          <div className="space-y-1.5">
            <span className="text-caption-1 text-label-secondary block">Source</span>
            <PermissionTip reason={founderOnly}>
              <SegmentedControl
                aria-label="Facts source"
                size="sm"
                options={SOURCE_OPTIONS}
                value={factsSource}
                disabled={!overview?.isFounder || setSource.isPending}
                onValueChange={(next) => {
                  if (overview?.isFounder) setSource.mutate({ realm, factsSource: next });
                }}
              />
            </PermissionTip>
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="text-footnote text-label font-medium">
              Differences ({mismatches.length})
            </span>
            {canApplyFacts && (
              <Button
                size="xs"
                variant="secondary"
                disabled={applyFacts.isPending}
                onClick={() => applyFacts.mutate({ realm })}
              >
                <RefreshDouble className="size-3.5" aria-hidden />
                Use map values
              </Button>
            )}
          </div>

          {mismatches.length > 0 && (
            <FacetList>
              {mismatches.slice(0, 30).map((m) => (
                <FacetRow
                  key={`${m.countryId}:${m.field}`}
                  leading={<WarningTriangle className="text-warning size-4" aria-hidden />}
                  title={`${m.countryName} · ${m.field}`}
                  subtitle={`Map: ${m.measured} · Stated: ${m.stated}`}
                  trailing={
                    canApplyFacts ? (
                      <Button
                        size="xs"
                        variant="ghost"
                        disabled={applyFacts.isPending}
                        onClick={() => applyFacts.mutate({ realm, countryId: m.countryId })}
                      >
                        Use map value
                      </Button>
                    ) : undefined
                  }
                />
              ))}
            </FacetList>
          )}
        </div>
      )}

      {tab === "wiki" && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <PermissionTip reason={founderOnly}>
              <Button
                size="sm"
                variant="default"
                disabled={!overview?.isFounder || syncWiki.isPending}
                onClick={() => syncWiki.mutate({ realm, dryRun: false })}
              >
                <RefreshDouble className="size-3.5" aria-hidden />
                Match wiki links
              </Button>
            </PermissionTip>
            <Button
              size="sm"
              variant="secondary"
              disabled={!overview?.canEdit || syncWiki.isPending}
              onClick={() => syncWiki.mutate({ realm, dryRun: true })}
            >
              Preview matches
            </Button>
          </div>
          {wikiSummary && (
            <div className="space-y-3">
              <div className="border-separator bg-surface-secondary grid grid-cols-2 gap-3 rounded-md border p-3 sm:grid-cols-4">
                <div>
                  <p className="text-caption-2 text-label-secondary">Scanned</p>
                  <p className="text-title-3 text-label font-semibold">{wikiSummary.scanned}</p>
                </div>
                <div>
                  <p className="text-caption-2 text-label-secondary">Matched</p>
                  <p className="text-title-3 text-label font-semibold">{wikiSummary.matched}</p>
                </div>
                <div>
                  <p className="text-caption-2 text-label-secondary">Updated</p>
                  <p className="text-title-3 text-label font-semibold">{wikiSummary.updated}</p>
                </div>
                <div>
                  <p className="text-caption-2 text-label-secondary">Broken links</p>
                  <p className="text-title-3 text-label font-semibold">{wikiSummary.broken}</p>
                </div>
              </div>
              {wikiSummary.brokenLinks.length > 0 && (
                <div className="space-y-1.5">
                  <span className="text-caption-1 text-warning font-medium">
                    Broken links ({wikiSummary.brokenLinks.length})
                  </span>
                  <FacetList>
                    {wikiSummary.brokenLinks.slice(0, 15).map((item) => (
                      <FacetRow
                        key={`${item.kind}:${item.id}`}
                        leading={<WarningTriangle className="text-warning size-4" aria-hidden />}
                        title={`${item.name} (${item.kind})`}
                        subtitle={`Missing article: ${item.wikiPageTitle}`}
                      />
                    ))}
                  </FacetList>
                </div>
              )}
              {wikiSummary.changes.length > 0 && (
                <div className="space-y-1.5">
                  <span className="text-caption-1 text-label font-medium">
                    Matched articles ({wikiSummary.changes.length})
                  </span>
                  <FacetList>
                    {wikiSummary.changes.slice(0, 15).map((item) => (
                      <FacetRow
                        key={`${item.kind}:${item.id}`}
                        title={`${item.name} (${item.kind})`}
                        subtitle={
                          item.previousTitle ? `${item.previousTitle} to ${item.matchedTitle}` : `Linked to ${item.matchedTitle}`
                        }
                      />
                    ))}
                  </FacetList>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {tab === "export" && (
        <div className="space-y-4">
          <div className="border-separator bg-surface-secondary space-y-3 rounded-md border p-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-footnote text-label font-medium">Whole map (GeoJSON)</p>
              <Button asChild size="xs" variant="default">
                <a href={exportUrl} download>
                  <Download className="size-3.5" aria-hidden />
                  Download
                </a>
              </Button>
            </div>
            {exportInfo && (
              <div className="flex flex-wrap gap-1.5">
                <Badge variant="secondary">{exportInfo.counts.nations} nations</Badge>
                <Badge variant="secondary">{exportInfo.counts.regions} regions</Badge>
                <Badge variant="secondary">{exportInfo.counts.cities} cities</Badge>
                <Badge variant="secondary">{exportInfo.counts.places} places</Badge>
                <Badge variant="secondary">{exportInfo.counts.water} water</Badge>
                <Badge variant="secondary">{exportInfo.counts.labels} labels</Badge>
              </div>
            )}
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-footnote text-label font-medium">Your permissions</span>
              {overview?.isFounder && <Badge variant="secondary">Founder / Staff</Badge>}
            </div>
            <FacetList>
              {MAP_GRANULAR_POWERS.map((power) => {
                const granted = !!overview?.mapPowers?.[power];
                const isFounderOnlyDefault = (
                  MAP_FOUNDER_ONLY_POWERS as readonly string[]
                ).includes(power);
                return (
                  <FacetRow
                    key={power}
                    title={MAP_POWER_LABELS[power]}
                    trailing={
                      <Badge variant={granted ? "success" : "secondary"}>
                        {granted ? (
                          <span className="inline-flex items-center gap-1">
                            <Check className="size-3" aria-hidden />
                            Allowed
                          </span>
                        ) : isFounderOnlyDefault ? (
                          "Founder only"
                        ) : (
                          "Not granted"
                        )}
                      </Badge>
                    }
                  />
                );
              })}
            </FacetList>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Sync & Control sheet (Batch 5): measured facts source, automatic Feature ↔ Wiki link matching,
 * whole-map GeoJSON export, and active granular map officer powers.
 */
export function SyncControlSheet({
  open,
  onOpenChange,
  initialTab,
  realm,
}: SyncControlSheetProps) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        aria-describedby={undefined}
        side="right"
        className="w-full overflow-y-auto sm:max-w-lg"
      >
        <SheetHeader className="pb-3">
          <SheetTitle>Sync &amp; control</SheetTitle>
        </SheetHeader>
        {open && <SyncControlBody key={initialTab} initialTab={initialTab} realm={realm} />}
      </SheetContent>
    </Sheet>
  );
}
