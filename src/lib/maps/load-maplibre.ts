import { withBasePath } from "~/lib/base-path";
import { setCurrentStyleEdits, styleEditsSchema } from "~/lib/map-styles/style-edits";

let styleEditsLoad: Promise<void> | undefined;

/** The admin's map style edits, fetched once per page load. The maps keep the built-in style if they don't arrive. */
async function loadStyleEdits(): Promise<void> {
  try {
    const response = await fetch(withBasePath("/api/maps/style"), {
      signal: AbortSignal.timeout(2000),
    });
    if (response.ok) setCurrentStyleEdits(styleEditsSchema.parse(await response.json()));
  } catch (error) {
    console.warn("[maps] The map style edits did not load; using the built-in style", error);
  }
}

/**
 * MapLibre 6 locates its web worker next to its own module via `import.meta.url`,
 * which points at a bundled chunk once Turbopack/webpack bundles it ("Worker failed
 * to load"). The worker and the shared chunk it imports are copied to
 * public/maplibre/ by the postinstall script; point MapLibre there.
 */
export async function loadMaplibre() {
  const [maplibregl] = await Promise.all([
    import("maplibre-gl"),
    (styleEditsLoad ??= loadStyleEdits()),
  ]);
  maplibregl.setWorkerUrl(withBasePath("/maplibre/maplibre-gl-worker.mjs"));
  return maplibregl;
}
