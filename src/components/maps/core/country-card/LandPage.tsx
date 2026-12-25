"use client";

import { api, type RouterOutputs } from "~/trpc/react";
import { rainAmount } from "~/lib/maps/climate-readout";
import {
  climateZoneColor,
  climateZoneLabel,
  type DrawnClimateColors,
} from "~/lib/maps/climate-zones";
import { CLIMATE_CODE_TO_NAME } from "~/lib/maps/geo-climate-codes";
import { ELEVATION_ZONES } from "~/lib/maps/geo-analytics";
import { knownPlace } from "~/lib/maps/known-place";
import { CLIMATE_TYPES } from "~/lib/worldgen/climate-system";
import { useRealmMapDisplay } from "../hooks/useRealmMapDisplay";
import { formatArea } from "../utils/measure-helpers";
import { CardSection, Facts, PlaceChip } from "./Facts";
import { PageState } from "./PageState";
import type { CardPageProps, GeographyFilter } from "./pages";
import { ZoneShares } from "./ZoneShares";

type Profile = RouterOutputs["geoCore"]["getCountryGeoProfile"];
type Resource = RouterOutputs["resources"]["getCountryResources"][number];

const RECENT = { staleTime: 10 * 60_000 };
const RISKS_SHOWN = 3;
/** A zone no colour is known for: a theme token, not a literal. */
const UNKNOWN_ZONE = "var(--color-label-secondary)";

const RISK_LABELS: Record<keyof Profile["crisisRisk"], string> = {
  hurricane: "Hurricane",
  earthquake: "Earthquake",
  drought: "Drought",
  flood: "Flood",
  wildfire: "Wildfire",
  pandemic: "Pandemic",
  famine: "Famine",
};

const whole = (n: number) => n.toLocaleString("en-US");
const modifier = (value: number | undefined) =>
  value === undefined ? null : `×${value.toFixed(2)}`;
const riskLevel = (score: number) => (score >= 0.6 ? "High" : score >= 0.3 ? "Medium" : "Low");

/** Ixnay's zones are Trewartha types, such as "Temperate Oceanic (Do)". */
function climateColor(type: string, drawn: DrawnClimateColors | null | undefined): string {
  const code = CLIMATE_TYPES.find((c) => type.endsWith(`(${c})`));
  return code ? climateZoneColor(code, drawn) : UNKNOWN_ZONE;
}

/** A realm's own climate key names and colours its zones; without one they take the colours its map draws. */
const climateShares = (
  { zones }: Profile["climate"],
  drawn: DrawnClimateColors | null | undefined
) =>
  zones.map(({ type, code, name, color, percentArea }) => ({
    label: code && name ? climateZoneLabel({ code, name }) : type,
    percentArea,
    color: color ?? climateColor(type, drawn),
  }));

const elevationShares = ({ zones }: Profile["elevation"]) =>
  zones.map(({ name, percentArea, minElev, maxElev }) => ({
    label: name,
    percentArea,
    color: ELEVATION_ZONES.find((zone) => zone.zoneName === name)?.color ?? UNKNOWN_ZONE,
    detail: `${whole(minElev)} to ${whole(maxElev)} m`,
  }));

function coastline({ coastlineKm, isIsland }: Profile["derived"]) {
  if (coastlineKm <= 0) return { label: "Coastline", value: "None, landlocked" };
  return {
    label: isIsland ? "Island coastline" : "Coastline",
    value: `${whole(coastlineKm)} km`,
  };
}

const KNOWN_TYPES = new Set(Object.values(CLIMATE_CODE_TO_NAME));

/** The risk rules read Trewartha types: a nation with no zone, or only a realm's own inventions, has none to read. */
const hasClimate = ({ climate }: Profile) =>
  climate.zones.some(({ type }) => KNOWN_TYPES.has(type));

/** The year from the realm's climate map; a realm without one has no rows. */
const yearRows = ({ meanTemperature, annualRain }: Profile["climate"]) =>
  meanTemperature == null || annualRain == null
    ? []
    : [
        { label: "Mean temperature", value: `about ${whole(meanTemperature)} °C` },
        { label: "Rain a year", value: rainAmount(annualRain) },
      ];

/** The highest risks. Without climate data only the earthquake risk, which follows terrain, is known; it comes first. */
function mainRisks(profile: Profile) {
  const { crisisRisk } = profile;
  const isKnown = (risk: keyof typeof RISK_LABELS) => hasClimate(profile) || risk === "earthquake";
  return (Object.keys(RISK_LABELS) as (keyof typeof RISK_LABELS)[])
    .sort((a, b) => Number(isKnown(b)) - Number(isKnown(a)) || crisisRisk[b] - crisisRisk[a])
    .slice(0, RISKS_SHOWN)
    .map((risk) => ({
      label: RISK_LABELS[risk],
      value: isKnown(risk) ? riskLevel(crisisRisk[risk]) : null,
    }));
}

function LandProfile({ profile }: { profile: Profile }) {
  const { area, climate, elevation, hydro, derived, applied } = profile;
  const drawn = useRealmMapDisplay()?.climateColors;
  return (
    <>
      <Facts
        rows={[
          { label: "Area", value: formatArea(area.areaKm2) },
          coastline(derived),
          { label: "Rivers", value: whole(hydro.riverCount) },
          { label: "Lakes", value: whole(hydro.lakeCount) },
        ]}
      />
      <CardSection title="Climate">
        {climate.zones.length > 0 && <ZoneShares zones={climateShares(climate, drawn)} />}
        <Facts rows={yearRows(climate)} />
      </CardSection>
      <CardSection title="Elevation">
        {elevation.zones.length > 0 && <ZoneShares zones={elevationShares(elevation)} />}
        <Facts
          rows={[
            {
              label: "Mean elevation",
              value: elevation.zones.length > 0 ? `${whole(elevation.meanElev)} m` : null,
            },
          ]}
        />
      </CardSection>
      <CardSection title="Risks">
        <Facts rows={mainRisks(profile)} />
      </CardSection>
      <CardSection title="Geographic modifiers">
        <Facts
          rows={[
            { label: "GDP", value: modifier(applied?.gdpModifier) },
            { label: "Trade", value: modifier(applied?.tradeModifier) },
            { label: "Infrastructure cost", value: modifier(applied?.infraCostModifier) },
          ]}
        />
      </CardSection>
    </>
  );
}

function Meter({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex flex-1 items-center gap-2">
      <span aria-hidden>{label}</span>
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={1}
        aria-valuenow={value}
        className="bg-fill-3 h-1.5 flex-1 overflow-hidden rounded-full"
      >
        <div className="bg-tint h-full" style={{ width: `${value * 100}%` }} />
      </div>
    </div>
  );
}

function ResourceList({ resources }: { resources: Resource[] }) {
  return (
    <ul className="divide-separator divide-y">
      {resources.map(({ id, name, resourceType, quantity, quality }) => (
        <li key={id} className="space-y-1 py-2">
          <p className="text-body text-label">{name}</p>
          <div className="text-footnote text-label-secondary flex gap-4">
            <Meter label="Quantity" value={quantity} />
            {/* Only farmland quality is graded (lib/maps/geographic-resources.ts) */}
            {resourceType === "agricultural" && <Meter label="Quality" value={quality} />}
          </div>
        </li>
      ))}
    </ul>
  );
}

/** The Land page: where the nation lies, its shape, climate, heights and risks, the stored modifiers and its resources. */
export function LandPage({ nation: { countryId }, onGeographyFilter }: CardPageProps) {
  const summary = api.countries.getMapSummary.useQuery({ countryId }, RECENT);
  const profile = api.geoCore.getCountryGeoProfile.useQuery({ countryId }, RECENT);
  const resources = api.resources.getCountryResources.useQuery({ countryId }, RECENT);
  const chip = (type: GeographyFilter["type"], place: string | null | undefined) => {
    const value = knownPlace(place);
    return value && <PlaceChip name={value} onChoose={() => onGeographyFilter({ type, value })} />;
  };

  return (
    <div className="space-y-5">
      <PageState
        loading={summary.isPending}
        error={summary.isError}
        subject="the continent and region"
        onRetry={() => void summary.refetch()}
      >
        <Facts
          rows={[
            { label: "Continent", value: chip("continent", summary.data?.continent) },
            { label: "Region", value: chip("region", summary.data?.region) },
          ]}
        />
      </PageState>
      <PageState
        loading={profile.isPending}
        error={profile.isError}
        subject="the land details"
        onRetry={() => void profile.refetch()}
      >
        {profile.data && <LandProfile profile={profile.data} />}
      </PageState>
      <CardSection title="Resources">
        <PageState
          loading={resources.isPending}
          error={resources.isError}
          subject="the resources"
          onRetry={() => void resources.refetch()}
        >
          {resources.data?.length ? (
            <ResourceList resources={resources.data} />
          ) : (
            <p className="text-body text-label-secondary">No resources yet.</p>
          )}
        </PageState>
      </CardSection>
    </div>
  );
}
