import type { PosterFlagSource } from "~/components/mycountry/dossier/CountryActionsHeader";
import { useFlag } from "~/hooks/useUnifiedFlags";
import { api } from "~/trpc/react";
import { useMapRealm } from "../MapRealmContext";

/** A nation's flag: the one on its record, else one found by its name in the realm the map shows. */
export function useCardFlag(countryId: string, name: string): PosterFlagSource {
  const { data: country, isPending } = api.countries.getByIdBasic.useQuery({ id: countryId });
  const stored = country?.flagUrl ?? null;
  const found = useFlag(isPending || stored ? undefined : name, useMapRealm());
  return {
    url: stored ?? (found.isPlaceholder ? null : found.flagUrl),
    loading: isPending || found.isLoading,
  };
}
