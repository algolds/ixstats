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

import { parseWikiSource } from "~/lib/wiki-os/config";
import { createFeatureOps } from "./feature-ops";
import { useFeatureMutations } from "./feature-mutations";

const toWikiCreateFields = (form: { wikiPageTitle?: string; wikiSource?: string }) =>
  form.wikiPageTitle
    ? {
        wikiPageTitle: form.wikiPageTitle,
        wikiSource: form.wikiSource ? parseWikiSource(form.wikiSource) : "ixwiki",
      }
    : {};

const toWikiEditFields = (
  form: { wikiPageTitle?: string; wikiSource?: string },
  isFormEdit: boolean
) => {
  if (form.wikiPageTitle !== undefined) {
    return {
      wikiPageTitle: form.wikiPageTitle || null,
      wikiSource: form.wikiPageTitle
        ? form.wikiSource
          ? parseWikiSource(form.wikiSource)
          : "ixwiki"
        : null,
    };
  }
  return isFormEdit ? { wikiPageTitle: null, wikiSource: null } : {};
};

interface UseMapFeatureMutationsOptions {
  countryId: string | undefined;
  selectedFeature: EditorFeature | null;
  pendingCoordinates: [number, number] | null;
  pendingGeometry: object | null;
  cityForm: CityFormData;
  subdivisionForm: SubdivisionFormData;
  poiForm: POIFormData;
  storyPinForm: StoryPinFormData;
  mapLabelForm: MapLabelFormData;
  peakForm: PeakFormData;
  riverForm: NamedRiverFormData;
  lakeForm: NamedLakeFormData;
  resetForm: () => void;
  setMode: (mode: EditorMode) => void;
  invalidateAllMapData: () => void;
  debouncedRefetch: () => void;
  setLastSavedAt: (date: Date) => void;
  setMutationError: (err: string | null) => void;
}

export function useMapFeatureMutations({
  countryId,
  selectedFeature,
  pendingCoordinates,
  pendingGeometry,
  cityForm,
  subdivisionForm,
  poiForm,
  storyPinForm,
  mapLabelForm,
  peakForm,
  riverForm,
  lakeForm,
  resetForm,
  setMode,
  invalidateAllMapData,
  debouncedRefetch,
  setLastSavedAt,
  setMutationError,
}: UseMapFeatureMutationsOptions) {
  const m = useFeatureMutations();

  const isMutating = Object.values(m).some((kind) =>
    Object.values(kind as Record<string, { isPending: boolean }>).some(
      (mutation) => mutation.isPending
    )
  );

  const onSuccess = () => {
    resetForm();
    setMode("view");
    invalidateAllMapData();
    debouncedRefetch();
    setLastSavedAt(new Date());
    setMutationError(null);
  };

  /** Run a mutation; failures surface as the server message, else `fallback`. */
  const attempt = async (fallback: string, work: () => Promise<void>) => {
    try {
      await work();
    } catch (e) {
      setMutationError(e instanceof Error && e.message ? e.message : fallback);
    }
  };

  /** A kind of editable feature: how it is named in errors, and its current form. */
  const kind = <F extends object>(noun: string, form: F) => ({ noun, form });
  type Kind<F extends object> = ReturnType<typeof kind<F>>;

  /** Fields every mutation needs; spread into its input. */
  type Scope = { countryId: string };

  /** Create at the pending point or from the drawn shape. */
  const create = async <P extends object>(
    k: { noun: string },
    pending: P | null,
    run: (scope: Scope, pending: P) => Promise<{ id: string }>
  ) => {
    if (!countryId || !pending) return;
    await attempt(`Failed to create ${k.noun}`, async () => {
      await run({ countryId }, pending);
      onSuccess();
    });
  };

  /** Edit the selected feature. */
  const edit = async <F extends object>(
    k: Kind<F>,
    override: Partial<F> | undefined,
    run: (scope: Scope, feature: EditorFeature, form: F) => Promise<unknown>
  ) => {
    if (!countryId || !selectedFeature) return;
    const form = { ...k.form, ...override };
    await attempt(`Failed to update ${k.noun}`, async () => {
      await run({ countryId }, selectedFeature, form);
      onSuccess();
    });
  };

  const city = kind("city", cityForm);
  const subdivision = kind("subdivision", subdivisionForm);
  const poi = kind("POI", poiForm);
  const storyPin = kind("story pin", storyPinForm);
  const mapLabel = kind("map label", mapLabelForm);
  const peak = kind("peak", peakForm);
  const river = kind("river", riverForm);
  const lake = kind("lake", lakeForm);

  const submitCity = () =>
    create(city, pendingCoordinates, (scope, coordinates) =>
      m.city.create.mutateAsync({
        ...scope,
        name: cityForm.name,
        cityType: cityForm.cityType,
        coordinates,
        population: cityForm.population,
        isNationalCapital: cityForm.isNationalCapital,
        isSubdivisionCapital: cityForm.isSubdivisionCapital,
        subdivisionId: cityForm.subdivisionId,
        ...toWikiCreateFields(cityForm),
      })
    );

  const submitEditCity = (overrideForm?: Partial<CityFormData>) =>
    edit(
      city,
      overrideForm,
      (scope, feature, form) =>
        m.city.update.mutateAsync({
          ...scope,
          cityId: feature.id,
          name: form.name,
          cityType: form.cityType,
          coordinates: feature.coordinates!,
          population: form.population,
          isNationalCapital: form.isNationalCapital,
          isSubdivisionCapital: form.isSubdivisionCapital,
          ...toWikiEditFields(form, overrideForm === undefined),
        })
    );

  const submitSubdivision = () =>
    create(subdivision, pendingGeometry, (scope, geometry) =>
      m.subdivision.create.mutateAsync({
        ...scope,
        name: subdivisionForm.name,
        type: subdivisionForm.type,
        level: subdivisionForm.level,
        geometry: geometry as Parameters<typeof m.subdivision.create.mutateAsync>[0]["geometry"],
        capital: subdivisionForm.capital,
        population: subdivisionForm.population,
      })
    );

  const submitEditSubdivision = (overrideForm?: Partial<SubdivisionFormData>) =>
    edit(
      subdivision,
      overrideForm,
      (scope, feature, form) =>
        m.subdivision.update.mutateAsync({
          ...scope,
          subdivisionId: feature.id,
          name: form.name,
          type: form.type,
          level: form.level,
          geometry: (feature.geometry || form.geometry) as Parameters<
            typeof m.subdivision.update.mutateAsync
          >[0]["geometry"],
          capital: form.capital,
          population: form.population,
        })
    );

  const submitPOI = () =>
    create(poi, pendingCoordinates, (scope, coordinates) =>
      m.poi.create.mutateAsync({
        ...scope,
        name: poiForm.name,
        category: poiForm.category,
        coordinates,
        description: poiForm.description,
        icon: poiForm.icon,
        ...toWikiCreateFields(poiForm),
      })
    );

  const submitEditPOI = (overrideForm?: Partial<POIFormData>) =>
    edit(
      poi,
      overrideForm,
      (scope, feature, form) =>
        m.poi.update.mutateAsync({
          ...scope,
          poiId: feature.id,
          name: form.name,
          category: form.category,
          coordinates: feature.coordinates!,
          description: form.description,
          icon: form.icon,
          ...toWikiEditFields(form, overrideForm === undefined),
        })
    );

  const submitStoryPin = () =>
    create(storyPin, pendingCoordinates, (scope, coordinates) =>
      m.storyPin.create.mutateAsync({
        ...scope,
        title: storyPinForm.title,
        coordinates,
        content: storyPinForm.content,
        ixTimeYear: storyPinForm.ixTimeYear,
        category: storyPinForm.category,
        ...toWikiCreateFields(storyPinForm),
      })
    );

  const submitEditStoryPin = (overrides?: Partial<StoryPinFormData>) =>
    edit(
      storyPin,
      overrides,
      (scope, feature, form) =>
        m.storyPin.update.mutateAsync({
          ...scope,
          pinId: feature.id,
          title: form.title,
          coordinates: feature.coordinates!,
          content: form.content,
          ixTimeYear: form.ixTimeYear,
          category: form.category,
          ...toWikiEditFields(form, !overrides),
        })
    );

  const submitMapLabel = () =>
    create(mapLabel, pendingCoordinates, (scope, coordinates) =>
      m.mapLabel.create.mutateAsync({
        ...scope,
        text: mapLabelForm.text,
        labelType: mapLabelForm.labelType,
        coordinates,
        fontSize: mapLabelForm.fontSize,
        color: mapLabelForm.color,
        ...toWikiCreateFields(mapLabelForm),
      })
    );

  const submitEditMapLabel = (overrides?: Partial<MapLabelFormData>) =>
    edit(
      mapLabel,
      overrides,
      (scope, feature, form) =>
        m.mapLabel.update.mutateAsync({
          ...scope,
          labelId: feature.id,
          text: form.text,
          labelType: form.labelType,
          coordinates: feature.coordinates!,
          fontSize: form.fontSize,
          color: form.color,
          ...toWikiEditFields(form, !overrides),
        })
    );

  const submitPeak = () =>
    create(peak, pendingCoordinates, (scope, coordinates) =>
      m.peak.create.mutateAsync({
        ...scope,
        name: peakForm.name,
        elevation: peakForm.elevation,
        coordinates,
        ...toWikiCreateFields(peakForm),
      })
    );

  const submitEditPeak = (overrideForm?: Partial<PeakFormData>) =>
    edit(
      peak,
      overrideForm,
      (scope, feature, form) =>
        m.peak.update.mutateAsync({
          ...scope,
          peakId: feature.id,
          name: form.name,
          elevation: form.elevation,
          coordinates: feature.coordinates!,
          ...toWikiEditFields(form, overrideForm === undefined),
        })
    );

  const submitRiver = () =>
    create(river, pendingGeometry, (scope, geometry) =>
      m.river.create.mutateAsync({
        ...scope,
        name: riverForm.name,
        geometry: geometry as Parameters<typeof m.river.create.mutateAsync>[0]["geometry"],
        ...toWikiCreateFields(riverForm),
      })
    );

  const submitEditRiver = (overrideForm?: Partial<NamedRiverFormData>) =>
    edit(
      river,
      overrideForm,
      (scope, feature, form) =>
        m.river.update.mutateAsync({
          ...scope,
          riverId: feature.id,
          name: form.name,
          ...toWikiEditFields(form, overrideForm === undefined),
        })
    );

  const submitLake = () =>
    create(lake, pendingGeometry, (scope, geometry) =>
      m.lake.create.mutateAsync({
        ...scope,
        name: lakeForm.name,
        geometry: geometry as Parameters<typeof m.lake.create.mutateAsync>[0]["geometry"],
        ...toWikiCreateFields(lakeForm),
      })
    );

  const submitEditLake = (overrideForm?: Partial<NamedLakeFormData>) =>
    edit(
      lake,
      overrideForm,
      (scope, feature, form) =>
        m.lake.update.mutateAsync({
          ...scope,
          lakeId: feature.id,
          name: form.name,
          ...toWikiEditFields(form, overrideForm === undefined),
        })
    );

  const deleteFeature = async (feature: EditorFeature) => {
    if (!countryId) return;
    await attempt("Failed to delete feature", async () => {
      await createFeatureOps(m, countryId)[feature.type]?.remove(feature.id);
      onSuccess();
    });
  };

  return {
    isMutating,
    submitCity,
    submitEditCity,
    submitSubdivision,
    submitEditSubdivision,
    submitPOI,
    submitEditPOI,
    submitStoryPin,
    submitEditStoryPin,
    submitMapLabel,
    submitEditMapLabel,
    submitPeak,
    submitEditPeak,
    submitRiver,
    submitEditRiver,
    submitLake,
    submitEditLake,
    deleteFeature,
  };
}
