import { api } from "~/trpc/react";
import { visiblePage, type CardView } from "~/lib/maps/country-card-state";
import {
  allianceSections,
  borderRows,
  domainRows,
  embassyRows,
  highlightTargets,
  publicAlliances,
  type RelationSection,
} from "~/lib/maps/relation-groups";

const RECENT = 10 * 60_000;

const list = (title: string, rows: RelationSection["rows"]): RelationSection[] =>
  rows.length > 0 ? [{ key: title, title, rows, highlighted: true }] : [];

/**
 * The open Relations group of the card, and what of it the map highlights. The page and the map both call it and share
 * its queries. Off the Relations page nothing runs and there is nothing to show.
 */
export function useRelationRows(view: CardView | null) {
  const open = view && visiblePage(view) === "relations" ? view : null;
  const countryId = open?.nation.countryId ?? "";
  const group = open?.group ?? "borders";
  const when = (enabled: boolean) => ({ enabled, staleTime: RECENT });

  const borders = api.geoCore.getNeighbors.useQuery({ countryId }, when(open?.group === "borders"));
  // With any group open: it decides whether the second one is called Domains or Sovereign
  const domains = api.geoSovereignty.getCountrySovereignty.useQuery(
    { countryId },
    when(open !== null)
  );
  const alliances = api.diplomaticPolicies.getAlliances.useQuery(
    { countryId },
    when(open?.group === "alliances")
  );
  const embassies = api.diplomaticEmbassies.getEmbassies.useQuery(
    { countryId },
    when(open?.group === "embassies")
  );
  const queries = { borders, domains, alliances, embassies };
  const { isPending, isError } = queries[group];
  const ruled = domains.data && domainRows(domains.data);

  const sectionsOf = {
    borders: () => list("Land borders", borderRows(borders.data ?? [])),
    domains: () => (ruled ? list(ruled.title, ruled.rows) : []),
    alliances: () =>
      allianceSections(publicAlliances(alliances.data ?? [], countryId), open?.allianceId ?? null),
    embassies: () => {
      const { abroad, hosted } = embassyRows(embassies.data ?? []);
      return [...list("Abroad", abroad), ...list("Hosted here", hosted)];
    },
  };
  const sections = open && !isError ? sectionsOf[group]() : [];

  return {
    loading: isPending,
    error: isError,
    retry: () => void queries[group].refetch(),
    domainsTitle: ruled?.title ?? "Domains",
    sections,
    targets: highlightTargets(sections.filter((s) => s.highlighted).flatMap((s) => s.rows)),
  };
}
