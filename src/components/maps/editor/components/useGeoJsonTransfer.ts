import { useCallback } from "react";
import { useNotify } from "~/hooks/useNotify";
import { featuresToGeoJSON } from "~/hooks/map-editor/editor-geo-ops";
import type { MapEditorInstance } from "../types/editor-state";

const MAX_IMPORT_BYTES = 20 * 1024 * 1024;

/** Export the editor's features as a GeoJSON download, and import a GeoJSON file as new features. */
export function useGeoJsonTransfer(editor: MapEditorInstance, mapName: string | undefined) {
  const notify = useNotify();

  const exportGeoJSON = useCallback(() => {
    const fc = featuresToGeoJSON(editor.allFeatures);
    if (fc.features.length === 0) {
      notify.info("Nothing to export");
      return;
    }
    const blob = new Blob([JSON.stringify(fc, null, 2)], { type: "application/geo+json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const slug = (mapName ?? "map").toLowerCase().replace(/[^a-z0-9]+/g, "-");
    a.href = url;
    a.download = `${slug}-features.geojson`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    notify.success(`Exported ${fc.features.length} features`);
  }, [editor.allFeatures, mapName, notify]);

  const importGeoJSON = useCallback(
    async (file: File) => {
      if (file.size > MAX_IMPORT_BYTES) {
        notify.error("The file is over 20 MB");
        return;
      }
      try {
        const doc: unknown = JSON.parse(await file.text());
        const result = await editor.importGeoJSON(doc);
        if (result.created === 0) {
          notify.warning(
            "Nothing imported",
            result.skipped > 0
              ? `${result.skipped} features are not points or polygons.`
              : "The file has no features."
          );
          return;
        }
        notify.success(
          `Imported ${result.created} feature${result.created === 1 ? "" : "s"}`,
          [
            result.skipped ? `${result.skipped} not points or polygons` : null,
            result.failed ? `${result.failed} failed` : null,
            "Undo (Ctrl+Z) removes it",
          ]
            .filter(Boolean)
            .join(" · ")
        );
      } catch (e) {
        notify.error("Could not import the file", e instanceof Error ? e.message : undefined);
      }
    },
    [editor, notify]
  );

  return { exportGeoJSON, importGeoJSON };
}
