export type MapInspectorKind = "pin" | "route" | "feature" | "country" | "none";

export interface MapInspectorInputs {
  pinOpen: boolean;
  routeOpen: boolean;
  featureOpen: boolean;
  countryOpen: boolean;
}

/**
 * Resolves which single right-side inspector context should be displayed on the main map.
 * Ensures at most one inspector panel occupies the right dock (or mobile bottom sheet) at a time,
 * preventing overlapping floating cards.
 */
export function resolveMapInspectorContext(inputs: MapInspectorInputs): MapInspectorKind {
  if (inputs.pinOpen) return "pin";
  if (inputs.routeOpen) return "route";
  if (inputs.featureOpen) return "feature";
  if (inputs.countryOpen) return "country";
  return "none";
}
