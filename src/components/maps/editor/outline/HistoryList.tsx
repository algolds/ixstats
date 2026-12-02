"use client";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { FacetList, FacetListSection, FacetRow } from "~/components/ui/facet-list";
import { useNotify } from "~/hooks/useNotify";
import { useMapRealm } from "~/components/maps/core/MapRealmContext";
import { api } from "~/trpc/react";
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

/** The realm map's History: every saved edit by anyone, newest first, grouped by day, each with Revert. */
export function HistoryList() {
  const realm = useMapRealm();
  const notify = useNotify();
  const utils = api.useUtils();
  const { data, isLoading } = api.geoEditor.mapHistory.useQuery({ realm, limit: 50 });
  const revert = api.geoEditor.revertMapChange.useMutation({
    onSuccess: () => {
      invalidateMapViews(utils, { list: true });
      void utils.geoEditor.mapHistory.invalidate();
    },
    onError: (error) => notify.error("Could not revert", error.message),
  });

  if (isLoading) return <p className="text-footnote text-label-secondary p-4">Loading the history.</p>;
  const items = data?.items ?? [];
  if (items.length === 0) {
    return <p className="text-footnote text-label-secondary p-4">No saved changes yet. Edits appear here as you make them.</p>;
  }
  const days = new Map<string, typeof items>();
  for (const item of items) {
    const label = dayLabel(new Date(item.createdAt));
    days.set(label, [...(days.get(label) ?? []), item]);
  }

  return (
    <FacetList variant="plain" className="py-2">
      {[...days].map(([label, dayItems]) => (
        <FacetListSection key={label} variant="plain" header={label}>
          {dayItems.map((item) => (
            <FacetRow
              key={item.id}
              title={item.summary}
              subtitle={`${item.byName} · ${TIME.format(new Date(item.createdAt))}`}
              trailing={
                item.revertedAt ? (
                  <Badge variant="secondary">Reverted</Badge>
                ) : item.canRevert ? (
                  <Button
                    variant="ghost"
                    size="xs"
                    disabled={revert.isPending}
                    onClick={async () => {
                      const ok = await confirmEditorAction({
                        title: `Revert “${item.summary}”?`,
                        description: "The map goes back to how it was before this change. The revert shows in History, so it can be reverted too.",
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
          ))}
        </FacetListSection>
      ))}
    </FacetList>
  );
}
