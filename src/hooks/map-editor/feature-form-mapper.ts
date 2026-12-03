import type {
  EditorFeature,
  EditorMode,
  CityFormData,
  SubdivisionFormData,
  POIFormData,
  StoryPinFormData,
  MapLabelFormData,
  PeakFormData,
  NamedRiverFormData,
  NamedLakeFormData,
} from "./editor-types";
import { MAP_LABEL_TYPE_IDS, STORY_PIN_CATEGORY_IDS, oneOf } from "./editor-types";
import { DEFAULT_MAP_LABEL, DEFAULT_STORY_PIN } from "./map-editor-defaults";

interface FeatureEditState {
  mode: EditorMode;
  cityForm?: CityFormData;
  subdivisionForm?: SubdivisionFormData;
  poiForm?: POIFormData;
  storyPinForm?: StoryPinFormData;
  mapLabelForm?: MapLabelFormData;
  peakForm?: PeakFormData;
  riverForm?: NamedRiverFormData;
  lakeForm?: NamedLakeFormData;
  editingRouteId?: string;
}

type PropertyValue = string | number | boolean | object | null | undefined;

const getString = (val: PropertyValue): string | undefined =>
  typeof val === "string" ? val : undefined;

const getNumber = (val: PropertyValue): number | undefined =>
  typeof val === "number" ? val : undefined;

export function mapFeatureToEditState(feature: EditorFeature): FeatureEditState {
  const p = feature.properties || {};

  switch (feature.type) {
    case "city":
      return {
        mode: "edit-city",
        cityForm: {
          name: feature.name,
          cityType: getString(p.cityType) || "city",
          population: getNumber(p.population),
          isNationalCapital: Boolean(p.isNationalCapital),
          isSubdivisionCapital: Boolean(p.isSubdivisionCapital),
          subdivisionId: getString(p.subdivisionId),
          wikiPageTitle: getString(p.wikiPageTitle),
          wikiSource: getString(p.wikiSource),
          elevation: getNumber(p.elevation),
          foundedYear: getNumber(p.foundedYear),
          coordinates: feature.coordinates,
        },
      };

    case "subdivision":
      return {
        mode: "edit-subdivision",
        subdivisionForm: {
          name: feature.name,
          type: getString(p.type) || "province",
          level: getNumber(p.level) || 1,
          capital: getString(p.capital),
          population: getNumber(p.population),
          areaSqKm: getNumber(p.areaSqKm),
          color: getString(p.color),
          wikiPageTitle: getString(p.wikiPageTitle),
          wikiSource: getString(p.wikiSource),
          geometry: feature.geometry,
        },
      };

    case "poi":
      return {
        mode: "edit-poi",
        poiForm: {
          name: feature.name,
          category: getString(p.category) || "landmark",
          description: getString(p.description),
          icon: getString(p.icon),
          wikiPageTitle: getString(p.wikiPageTitle),
          wikiSource: getString(p.wikiSource),
          subdivisionId: getString(p.subdivisionId),
          coordinates: feature.coordinates,
          storyContent: getString(p.storyContent) || getString(p.content),
          ixTimeYear: getNumber(p.ixTimeYear),
          eraLabel: getString(p.eraLabel),
          importance: getNumber(p.importance),
          storylineId: getString(p.storylineId),
        },
      };

    case "storyPin":
      return {
        mode: "edit-poi",
        storyPinForm: {
          ...DEFAULT_STORY_PIN,
          title: feature.name,
          content: getString(p.content) || getString(p.description) || "",
          contentFormat: p.contentFormat === "markdown" ? "markdown" : "plain",
          category: oneOf(STORY_PIN_CATEGORY_IDS, getString(p.category)) ?? "cultural",
          importance: getNumber(p.importance) ?? DEFAULT_STORY_PIN.importance,
          eraLabel: getString(p.eraLabel),
          storylineId: getString(p.storylineId),
          ixTimeYear: getNumber(p.ixTimeYear),
          wikiPageTitle: getString(p.wikiPageTitle),
          wikiSource: getString(p.wikiSource),
          coordinates: feature.coordinates,
        },
        poiForm: {
          name: feature.name,
          category: getString(p.category) || "cultural",
          description: getString(p.content) || getString(p.description),
          icon: getString(p.icon),
          wikiPageTitle: getString(p.wikiPageTitle),
          wikiSource: getString(p.wikiSource),
          subdivisionId: getString(p.subdivisionId),
          coordinates: feature.coordinates,
          storyContent: getString(p.content),
          ixTimeYear: getNumber(p.ixTimeYear),
          eraLabel: getString(p.eraLabel),
          importance: getNumber(p.importance),
          storylineId: getString(p.storylineId),
        },
      };

    case "mapLabel":
      return {
        mode: "view",
        mapLabelForm: {
          ...DEFAULT_MAP_LABEL,
          text: feature.name,
          labelType: oneOf(MAP_LABEL_TYPE_IDS, getString(p.labelType)) ?? "region",
          fontSize: getNumber(p.fontSize) || 14,
          color: getString(p.color) || "#000000",
          rotation: getNumber(p.rotation) ?? DEFAULT_MAP_LABEL.rotation,
          letterSpacing: getNumber(p.letterSpacing) ?? DEFAULT_MAP_LABEL.letterSpacing,
          fontWeight: getString(p.fontWeight) || DEFAULT_MAP_LABEL.fontWeight,
          opacity: getNumber(p.opacity) ?? DEFAULT_MAP_LABEL.opacity,
          minZoom: getNumber(p.minZoom) ?? DEFAULT_MAP_LABEL.minZoom,
          maxZoom: getNumber(p.maxZoom) ?? DEFAULT_MAP_LABEL.maxZoom,
          wikiPageTitle: getString(p.wikiPageTitle),
          wikiSource: getString(p.wikiSource),
          coordinates: feature.coordinates,
        },
      };

    case "peak":
      return {
        mode: "edit-peak",
        peakForm: {
          name: feature.name,
          elevation: getNumber(p.elevation) || 0,
          prominence: getNumber(p.prominence),
          subdivisionId: getString(p.subdivisionId),
          wikiPageTitle: getString(p.wikiPageTitle),
          wikiSource: getString(p.wikiSource),
          coordinates: feature.coordinates,
        },
      };

    case "river":
      return {
        mode: "edit-river",
        riverForm: {
          name: feature.name,
          wikiPageTitle: getString(p.wikiPageTitle),
          wikiSource: getString(p.wikiSource),
          geometry: feature.geometry,
        },
      };

    case "lake":
      return {
        mode: "edit-lake",
        lakeForm: {
          name: feature.name,
          waterType: getString(p.waterType) || "freshwater",
          wikiPageTitle: getString(p.wikiPageTitle),
          wikiSource: getString(p.wikiSource),
          geometry: feature.geometry,
        },
      };

    case "route":
      return {
        mode: "edit-route",
        editingRouteId: feature.id,
      };

    default:
      return { mode: "view" };
  }
}
