"use client";

import Link from "next/link";
import { Button } from "~/components/ui/button";
import { useNotify } from "~/hooks/useNotify";
import { api } from "~/trpc/react";
import { requestSubject } from "~/lib/maps/editor/attention";
import {
  claimantName,
  nationClaims,
  nationRequests,
  type NationRef,
} from "~/lib/maps/editor/nation-changes";
import { realmManageHref } from "~/lib/maps/realm-world-editor";
import { invalidateMapViews } from "../hooks/state/geo-invalidation";
import { confirmEditorAction } from "../components/EditorConfirmDialog";
import { InspectorSection as Section } from "./InspectorSection";

const WHEN = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
});
const RECENT_LIMIT = 5;

interface NationChangesProps {
  realm: string | undefined;
  /** The realm's slug, for its claims and its claim review page */
  realmSlug: string | null;
  nation: NationRef;
  /** Set when the viewer reviews this realm's player requests */
  requestRealm: string | null;
  canApprove: boolean;
  /** Opens a request in the inspector (its outline on the map, the full review) */
  onOpenRequest: (requestId: string) => void;
  onReverted?: () => void;
}

/** What is waiting on the selected nation (player requests, claims) and its last saved changes. */
export function NationChanges({
  realm,
  realmSlug,
  nation,
  requestRealm,
  canApprove,
  onOpenRequest,
  onReverted,
}: NationChangesProps) {
  const notify = useNotify();
  const utils = api.useUtils();
  const { data: queue = [] } = api.geoEditor.realmEditQueue.useQuery(
    { realm: requestRealm ?? undefined },
    { enabled: !!requestRealm }
  );
  const { data: realmClaims = [] } = api.realms.listClaims.useQuery(
    { status: "pending" },
    { enabled: !!realmSlug }
  );
  const { data: history } = api.geoEditor.mapHistory.useQuery(
    { realm, countryId: nation.countryId ?? undefined, limit: RECENT_LIMIT },
    { enabled: !!nation.countryId }
  );

  const afterChange = () => {
    invalidateMapViews(utils, { list: true });
    void utils.geoEditor.realmEditQueue.invalidate();
    void utils.geoEditor.mapHistory.invalidate();
    void utils.geoEditor.mapUndoState.invalidate();
  };
  const fail = (title: string) => (error: { message: string }) =>
    notify.error(title, error.message);
  const approve = api.geoEditor.realmApproveEdit.useMutation({
    onSuccess: afterChange,
    onError: fail("Could not approve the request"),
  });
  const reject = api.geoEditor.realmRejectEdit.useMutation({
    onSuccess: afterChange,
    onError: fail("Could not reject the request"),
  });
  const revert = api.geoEditor.revertMapChange.useMutation({
    onSuccess: () => {
      afterChange();
      onReverted?.();
    },
    onError: fail("Could not revert"),
  });

  const requests = requestRealm ? nationRequests(queue, nation) : [];
  const claims = nationClaims(realmClaims, realmSlug, nation);
  // the server filters by nation for realm editors; this keeps the list right for anyone else
  const recent = (history?.items ?? []).filter((i) => i.countryId === nation.countryId);
  const reviewing = approve.isPending || reject.isPending;
  const pending = requests.length + claims.length;

  return (
    <Section title={pending > 0 ? `Changes · ${pending} pending` : "Changes"} defaultOpen>
      {requests.length > 0 && (
        <Group label="Pending requests">
          {requests.map((r) => (
            <li key={r.id} className="space-y-1.5">
              <ChangeLine
                title={`${r.countryName} asks to change ${requestSubject(r.editType)}`}
                detail={WHEN.format(new Date(r.createdAt))}
              />
              <div className="flex flex-wrap gap-1.5">
                {canApprove && (
                  <>
                    <Button
                      size="xs"
                      disabled={reviewing}
                      onClick={() =>
                        approve.mutate({ editId: r.id, realm: requestRealm ?? undefined })
                      }
                    >
                      Approve
                    </Button>
                    <Button
                      variant="outline"
                      size="xs"
                      disabled={reviewing}
                      onClick={() =>
                        reject.mutate({ editId: r.id, realm: requestRealm ?? undefined })
                      }
                    >
                      Reject
                    </Button>
                  </>
                )}
                <Button variant="ghost" size="xs" onClick={() => onOpenRequest(r.id)}>
                  Show on map
                </Button>
              </div>
            </li>
          ))}
        </Group>
      )}

      {claims.length > 0 && realmSlug && (
        <Group label="Pending claims">
          {claims.map((c) => (
            <li key={c.id}>
              <ChangeLine
                title={`${claimantName(c.user)} claims ${c.country?.name ?? c.wikiPageTitle ?? "this nation"}`}
                detail={WHEN.format(new Date(c.createdAt))}
              />
            </li>
          ))}
          <li>
            <Button asChild variant="ghost" size="xs">
              <Link href={realmManageHref(realmSlug, "claims")}>Review claims</Link>
            </Button>
          </li>
        </Group>
      )}

      {pending === 0 && (
        <p className="text-footnote text-label-secondary">Nothing pending for this nation.</p>
      )}

      {nation.countryId && (
        <Group label="Recent">
          {recent.length === 0 && (
            <li className="text-footnote text-label-secondary">No saved changes yet.</li>
          )}
          {recent.map((item) => (
            <li
              key={item.id}
              className={
                item.revertedAt ? "flex items-start gap-2 opacity-60" : "flex items-start gap-2"
              }
            >
              <ChangeLine
                title={item.summary}
                detail={`${item.byName} · ${WHEN.format(new Date(item.createdAt))}${item.revertedAt ? " · undone" : ""}`}
              />
              {item.canRevert && (
                <Button
                  variant="ghost"
                  size="xs"
                  className="ml-auto shrink-0"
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
              )}
            </li>
          ))}
        </Group>
      )}
    </Section>
  );
}

function Group({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-subhead text-label-secondary">{label}</h3>
      <ul className="space-y-2">{children}</ul>
    </section>
  );
}

function ChangeLine({ title, detail }: { title: string; detail: string }) {
  return (
    <div className="min-w-0">
      <p className="text-footnote text-label">{title}</p>
      <p className="text-caption-1 text-label-secondary">{detail}</p>
    </div>
  );
}
