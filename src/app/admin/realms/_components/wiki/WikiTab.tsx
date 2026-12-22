"use client";

import { useState } from "react";
import { api } from "~/trpc/react";
import { Label } from "~/components/ui/label";
import { ValueSelect } from "~/components/ui/value-select";
import { RealmWikiPanel } from "./RealmWikiPanel";

/** /admin/realms "Wiki": pick a realm, then its wiki settings, discovery and chosen map. */
export function WikiTab() {
  const { data: realms, isLoading } = api.realms.adminListRealms.useQuery();
  const [slug, setSlug] = useState<string | null>(null);
  const chosen = slug ?? realms?.find((r) => r.id !== "default")?.slug ?? null;

  if (isLoading) return <p className="text-label-secondary text-body">Loading realms…</p>;
  return (
    <div className="flex flex-col gap-6">
      <div className="flex max-w-sm flex-col gap-1">
        <Label htmlFor="wiki-realm">Realm</Label>
        <ValueSelect
          value={chosen ?? undefined}
          onValueChange={setSlug}
          options={(realms ?? []).map((realm) => [realm.slug, realm.name] as const)}
          id="wiki-realm"
          placeholder="Choose a realm"
        />
      </div>
      {chosen ? (
        <RealmWikiPanel key={chosen} slug={chosen} />
      ) : (
        <p className="text-label-secondary text-body">Create a realm first.</p>
      )}
    </div>
  );
}
