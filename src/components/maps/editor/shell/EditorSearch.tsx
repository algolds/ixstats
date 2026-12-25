"use client";

import { useEffect, useState } from "react";
import { FacetMaterial } from "~/components/ui/facet";
import { FacetList, FacetListSection, FacetRow } from "~/components/ui/facet-list";
import { SearchField } from "~/components/ui/search-field";
import { useMapRealm } from "~/components/maps/core/MapRealmContext";
import { api } from "~/trpc/react";
import { parseCoordinates } from "~/lib/maps/parse-coordinates";

const KIND: Record<string, string> = {
  country: "Nation",
  political: "Nation",
  city: "City",
  poi: "Place",
  subdivision: "Region",
  label: "Label",
};

export interface SearchHit {
  type: string;
  id: string;
  name: string;
  countryId?: string | null;
  centroidLng: number;
  centroidLat: number;
}

interface EditorSearchProps {
  /** The outline's filter text (the field filters the outline as you type) */
  value: string;
  onValueChange: (value: string) => void;
  placeholder: string;
  /** Enter with no realm-wide pick: the outline's own first match */
  onEnter: () => void;
  onPick: (hit: SearchHit) => void;
  onFlyTo: (lng: number, lat: number) => void;
}

/**
 * The top bar's search: filters the outline, and lists matching nations, regions, cities and places across the realm
 * (or flies to typed coordinates such as `41.9, 12.5`).
 */
export function EditorSearch({
  value,
  onValueChange,
  placeholder,
  onEnter,
  onPick,
  onFlyTo,
}: EditorSearchProps) {
  const realm = useMapRealm();
  const [open, setOpen] = useState(false);
  const query = value.trim();
  const [debouncedQuery, setDebouncedQuery] = useState(query);
  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(query), 200);
    return () => clearTimeout(t);
  }, [query]);
  const coords = parseCoordinates(query);
  const { data } = api.geoCore.searchFeatures.useQuery(
    { query: debouncedQuery, realm, limit: 8 },
    { enabled: open && debouncedQuery.length >= 2 && !coords }
  );
  const hits = coords ? [] : (data ?? []);

  const pick = (hit: SearchHit) => {
    setOpen(false);
    onPick(hit);
  };

  return (
    <div
      className="relative"
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setOpen(false)}
    >
      <SearchField
        size="sm"
        aria-label="Search the map"
        placeholder={placeholder}
        value={value}
        onValueChange={(v) => {
          onValueChange(v);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setOpen(false);
          if (e.key !== "Enter") return;
          if (coords) onFlyTo(coords[0], coords[1]);
          else onEnter();
          setOpen(false);
        }}
      />
      {open && (coords || hits.length > 0) && (
        <FacetMaterial
          layer="overlay"
          className="rounded-card bg-surface-elevated z-popover absolute top-full right-0 mt-1 w-72 py-1"
        >
          <FacetList variant="plain">
            <FacetListSection variant="plain" aria-label="Search results">
              {coords ? (
                <FacetRow
                  title={`Go to ${coords[1]}, ${coords[0]}`}
                  subtitle="Coordinates"
                  onClick={() => {
                    setOpen(false);
                    onFlyTo(coords[0], coords[1]);
                  }}
                />
              ) : (
                hits.map((hit) => (
                  <FacetRow
                    key={`${hit.type}:${hit.id}`}
                    title={hit.name}
                    subtitle={KIND[hit.type] ?? hit.type}
                    onClick={() => pick(hit)}
                  />
                ))
              )}
            </FacetListSection>
          </FacetList>
        </FacetMaterial>
      )}
    </div>
  );
}
