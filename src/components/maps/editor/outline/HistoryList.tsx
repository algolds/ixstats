"use client";

import { Fragment, useState } from "react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { FacetList, FacetListSection, FacetRow } from "~/components/ui/facet-list";
import { SegmentedControl } from "~/components/ui/segmented-control";
import { ValueSelect } from "~/components/ui/value-select";
import { useNotify } from "~/hooks/useNotify";
import { useMapRealm } from "~/components/maps/core/MapRealmContext";
import { api } from "~/trpc/react";
import { HISTORY_KIND_GROUPS, HISTORY_KIND_LABELS, type HistoryKindGroup } from "~/lib/maps/editor/history-kinds";
import { invalidateMapViews } from "../hooks/state/geo-invalidation";
import { confirmEditorAction } from "../components/EditorConfirmDialog";

const DAY = new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long" });
const TIME = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

const dayLabel = (d: Date) => {
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return "Today";
  const yesterday = new Date(today.getTime() - 86_400_000);
  return d.toDateString() === yesterday.toDateString() ? "Yesterday" : DAY.format(d);
};

type Kind = HistoryKindGroup | "all";
const KIND_OPTIONS: readonly (readonly [Kind, string])[] = [
  ["all", "All changes"],
  ...(Object.keys(HISTORY_KIND_GROUPS) as HistoryKindGroup[]).map((k) => [k, HISTORY_KIND_LABELS[k]] as const),
];

interface HistoryListProps {
  /** The nation open in the editor, offered as a filter */
  nation?: { id: string; name: string } | null;
  /** Runs after a Revert succeeds so the editor refreshes open features and optionally fits the changed area */
  onReverted?: (bbox: [number, number, number, number] | null) => void;
  /** Opens the Checkpoints & Compare sheet (world editor only) */
  onOpenCheckpoints?: () => void;
}

/**
 * The realm map's History and undo timeline: saved edits newest first, grouped by day. "You are here" sits above the
 * edit Undo would act on; undone edits are greyed. Filters run on the server.
 */
export function HistoryList({ nation, onReverted, onOpenCheckpoints }: HistoryListProps) {
  const realm = useMapRealm();
  const notify = useNotify();
  const utils = api.useUtils();
  const [filtersState, setFiltersState] = useState<{
    who: "everyone" | "mine";
    kind: Kind;
    nationOnly: boolean;
    limit: number;
  }>({
    who: "everyone",
    kind: "all",
    nationOnly: false,
    limit: 50,
  });
  const { who, kind, nationOnly, limit } = filtersState;
  const { data, isLoading, isFetching, error } = api.geoEditor.mapHistory.useQuery({
    realm,
    limit,
    mine: who === "mine" || undefined,
    kind: kind === "all" ? undefined : kind,
    countryId: nationOnly && nation ? nation.id : undefined,
  });
  const { data: undo } = api.geoEditor.mapUndoState.useQuery({ realm });
  const revert = api.geoEditor.revertMapChange.useMutation({
    onSuccess: (result) => {
      invalidateMapViews(utils, { list: true });
      void utils.geoEditor.mapHistory.invalidate();
      void utils.geoEditor.mapUndoState.invalidate();
      onReverted?.(result.bbox ?? null);
    },
    onError: (error) => notify.error("Could not revert", error.message),
  });

  const items = data?.items ?? [];
  const days = new Map<string, typeof items>();
  for (const item of items) {
    const label = dayLabel(new Date(item.createdAt));
    days.set(label, [...(days.get(label) ?? []), item]);
  }

  const filters = (
    <div className="flex flex-col gap-2 px-4 pt-3">
      <SegmentedControl
        size="sm"
        fullWidth
        aria-label="Whose changes"
        value={who}
        onValueChange={(next) => setFiltersState((prev) => ({ ...prev, who: next, limit: 50 }))}
        options={[
          { value: "everyone", label: "Everyone" },
          { value: "mine", label: "Mine" },
        ]}
      />
      <div className="flex gap-2">
        <ValueSelect
          size="sm"
          className="min-w-0 flex-1"
          aria-label="Kind of change"
          value={kind}
          onValueChange={(next) => setFiltersState((prev) => ({ ...prev, kind: next, limit: 50 }))}
          options={KIND_OPTIONS}
        />
        {nation && (
          <Button
            variant={nationOnly ? "secondary" : "ghost"}
            size="sm"
            aria-pressed={nationOnly}
            onClick={() =>
              setFiltersState((prev) => ({ ...prev, nationOnly: !prev.nationOnly, limit: 50 }))
            }
          >
            {nation.name} only
          </Button>
        )}
      </div>
      {onOpenCheckpoints && (
        <Button variant="secondary" size="xs" className="w-full" onClick={onOpenCheckpoints}>
          Drafts, checkpoints &amp; compare…
        </Button>
      )}
    </div>
  );

  const empty = isLoading ? "Loading the history." : "No saved changes match. Edits appear here as you make them.";
  if (items.length === 0) {
    return (
      <>
        {filters}
        <p className="text-footnote text-label-secondary p-4">{empty}</p>
      </>
    );
  }

  return (
    <>
      {filters}
      <FacetList variant="plain" className="py-2">
        {[...days].map(([label, dayItems]) => (
          <FacetListSection key={label} variant="plain" header={label}>
            {dayItems.map((item) => {
              const here = item.id === undo?.undo?.id;
              return (
                <Fragment key={item.id}>
                  {here && (
                    <li aria-hidden className="text-caption-1 text-label-secondary flex items-center gap-2 px-4 py-1">
                      <span className="bg-separator h-px flex-1" />
                      You are here
                      <span className="bg-separator h-px flex-1" />
                    </li>
                  )}
                  <FacetRow
                    aria-current={here ? "step" : undefined}
                    className={item.revertedAt ? "opacity-60" : undefined}
                    title={item.summary}
                    subtitle={`${item.byName} · ${TIME.format(new Date(item.createdAt))}`}
                    trailing={
                      item.revertedAt ? (
                        <Badge variant="secondary">Undone</Badge>
                      ) : item.canRevert ? (
                        <Button
                          variant="ghost"
                          size="xs"
                          disabled={revert.isPending}
                          onClick={async () => {
                            const ok = await confirmEditorAction({
                              title: `Revert “${item.summary}”?`,
                              description:
                                "The map goes back to how it was before this change. Redo or History can bring it back.",
                              confirmLabel: "Revert",
                            });
                            if (ok) revert.mutate({ realm, entryId: item.id });
                          }}
                        >
                          Revert
                        </Button>
                      ) : undefined
                    }
                  />
                </Fragment>
              );
            })}
          </FacetListSection>
        ))}
      </FacetList>
      {error && (
        <p className="text-footnote text-destructive px-4 py-2">
          Could not load history: {error.message}
        </p>
      )}
      {data?.nextCursor && limit < 100 && (
        <div className="px-4 pb-3">
          <Button
            variant="ghost"
            size="xs"
            className="w-full"
            disabled={isFetching}
            onClick={() =>
              setFiltersState((prev) => ({ ...prev, limit: Math.min(100, prev.limit + 50) }))
            }
          >
            {isFetching ? "Loading…" : "Load earlier changes"}
          </Button>
        </div>
      )}
    </>
  );
}
