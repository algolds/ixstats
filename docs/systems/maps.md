# 🗺️ Atlas — Spatial Geography & Cartographic Studio

**Last updated:** 2026-12-25

**Parent App Suite:** Atlas (`INTERNAL_VERSIONS.apps.ixworld` = 7, public v5; `IXWORLD_VERSION` reads the public registry; `IxWorld` is the in-code app name)  
**Engine:** Atlas Spatial Engine (`ATLAS_ENGINE_VERSION = 6`)  
**Subsystems:** Interactive World Map, Vector Map Editor Studio, Spatial Geographic Analyzer, Atlas admin and World Studio  
**Primary Action:** `MAP` | **Domain Accent:** Chart shallows (`data-app="maps"`, `#05667a` / `#69cee6`)  
**Routes:** `/maps` (players edit their own nation in place; `?realm=<slug>&editor=world` opens the World tab), `/mycountry/map-editor` (the same country editor, full-screen), `/admin/maps/editor` (world editor), `/admin/maps` (Atlas, the admin home for every realm's map), `/admin/maps/realms/<slug>` (a realm's page), `/admin/maps/studio` (World Studio), `maps.ixwiki.com` (the main app's `/maps` page: nginx sends it and its requests to `ixstats-web` on :3550, every other path 301s to beta.ixwiki.com) | **Status:** see [SYSTEM_STATUS.md](SYSTEM_STATUS.md) (interactive map and worldgen ✅ Live; map editor 🟡 Partial)  

Atlas is the spatial, cartographic, and worldbuilding studio for IxStates. Built on **MapLibre GL JS**, it powers interactive vector globe maps, procedural realm generation, grounded manual IxEarth cartography, admin GIS suites, and precision player territory editors.

### Core Foundation: "Geography is King"
In IxStates, geography is the source of truth for borders, area and adjacency. Its reach into the economy is narrower than the aspiration:
- **Topological Ground Truth**: Live neighbour queries use PostGIS spatial geometry (`ST_Touches`, `ST_Intersection`; `geo/core/geo-profile.ts`, `national-issues/neighbors.ts`). The stored `MapLayer.neighbors` column is rebuilt from PostGIS after every map import that carries political regions (the realm map import and its rollback, so imported realms get neighbours too) and by the admin `rebuildAdjacency` mutation (`lib/maps/adjacency.ts`).
- **Climate & Biomes**: The bbox-estimated geo profile derives `CountryGeoProfile.gdpModifier`, `tradeModifier` and `infraCostModifier` (`computeEconomicGeoModifiers`, `src/lib/maps/geo-analytics.ts`). These are written and displayed only (`country-card/LandPage.tsx`); no economy code reads them. The simulation's geographic inputs are `landArea`, the national-issues snapshot (landlocked, coastline) and the bottom-up rollup. **Geographic resources** (AT-9): the admin **Recalc** action (`geoCore.recalculateGeoProfiles`) only queues the work and returns `{ queued, lastRunAt }` (the toast says when the job last ran, or that no run is recorded): the `geo-profiles` cron job (`geo/core/profile-job.ts`; add it to `CRON_ENABLED_JOBS`, every 5 minutes, one country at a time) recomputes each stale or missing profile and also rewrites the country's `GeographicResource` rows from PostGIS (`src/lib/maps/geographic-resources.ts`): freshwater for its three longest rivers and three largest lakes inside the border, a fishery on the coast (the border not shared with a neighbour) when `coastlineKm > 0`, and farmland weighted by each clipped climate zone's agriculture factor. `quantity` is the measured size on a fixed scale (1000 km of river, 1000 km² of lake, 2000 km of coast, the arable share); only farmland gets a `quality` (its mean agriculture factor), so the card's Land page shows quality for farmland only. There is no geology data, so no mineral, oil, gas or forest resources are written. Like the profiles, they are display only. The Labs pipeline that showed sample profiles and resources is gone: a generated world's nation slots are ordinary `Country` rows with a border, so the same job covers them once they exist.
- **Dual Pipeline Architecture**: The Atlas Engine unifies two distinct cartographic streams under one high-performance WebGL renderer:
  1. **Grounded Manual IxEarth Pipeline**: Exact affine transformation ($25625 \times 15729$ viewBox $\to$ WGS84 coordinates), manual hypsometric contour stacking, topological seam-locking, and 12 Trewartha climate biomes.
  2. **Procedural UPG v2 Vector Pipeline**: ~100,000-seed Voronoi spatial mesh (`WorldGraph`; 63,742 cells after latitude thinning), 5 Lloyd iterations, coastal hypsometric damping, and Catmull-Rom spline vector subdivision (2 passes for polygons, 3 for rivers).

---

## Prerequisite Map Conversion & Processing Pipeline

Raw map graphics (SVG vector files or PNG raster maps) undergo a multi-pass parsing, affine coordinate transformation, topological repair, and compression pipeline (`src/lib/maps/geojson-compress.ts`, and `src/lib/flags/svg-parser.ts` for the SVG metadata and path helpers that remain). A realm's political map from a flat-colour image, an SVG of nations or GeoJSON goes through the [realm map import engine](#realm-map-import-engine). The layered Inkscape SVG pipeline (`LayeredSvgPipeline`, `runPipeline`), the per-layer SVG uploader and the old SVG-to-GeoJSON parser and PNG tracer (`parseSvgToGeoJson`, `convertPngToSvg`, `potrace`) are gone; the province importer still uses `extractProvincesFromPng` in `png-to-svg.ts`.

```
┌──────────────────────────────────────────────────────────────────────────┐
│                   PREREQUISITE MAP CONVERSION PIPELINE                   │
├──────────────┬──────────────┬──────────────┬──────────────┬──────────────┤
│ Source File  │ SVG Parsing  │ Affine WGS84 │ Antimeridian │ Compression  │
│ (SVG / PNG   │ Bezier       │ Transformation│ & Topology  │ DP Truncate  │
│ raster)      │ flattening   │ (px → deg)   │ Seam lock    │ Dedup points │
└──────────────┴──────────────┴──────────────┴──────────────┴──────────────┘
```

1. **SVG helpers (`svg-parser.ts`)**: `extractSvgMetadata` reads an SVG's viewBox, size and layer list with `@xmldom/xmldom`; `pathCommandsToRings` (with `calculateCentroid`, `calculateBoundingBox` and `extractFillColor`) flattens path commands into rings, and `featureIdToDisplayName` names a feature. The old whole-file parser `parseSvgToGeoJson` and the PNG tracer (`convertPngToSvg`, which used `potrace`) were removed with the Labs map pipeline; the realm map import engine and the province importer have their own SVG and PNG readers. Rings are assembled by containment, not winding (`src/lib/maps/ring-assembly.ts`): a ring inside an odd number of rings is a hole of the smallest ring containing it, so a lake stays a lake whichever way it was drawn, and an island in it is land again. A path's explicit `fill-rule: nonzero` follows the windings instead, as a browser draws it. Output is RFC 7946 (outer rings counter-clockwise, holes clockwise), and every area helper subtracts holes.
2. **Affine WGS84 Transformation (`src/lib/flags/svg-coordinate-config.ts`)**: Converts 2D SVG pixel viewBox space to geographic coordinates with an isotropic affine transform fitted from a calibration (`createConfigFromCalibration`, `svgToWgs84`). The fixed IxEarth configuration (`25625 × 15729`, ~22.77 px per degree) was removed with the parser that used it.
3. **Topology Locking (`src/lib/maps/shared-vertex-builder.ts`)**: Merges shared boundary vertices between adjacent nations into a unified vertex lookup topology, preventing tearing or slivers.
4. **GeoJSON Optimization (`geojson-compress.ts`)**: Radial-distance plus Douglas-Peucker geometry simplification (`@turf/simplify`), coordinate precision truncation (4 decimal places, $\sim 11\text{m}$, for political borders; 3 for decorative layers), and consecutive duplicate-point removal. Sutherland-Hodgman antimeridian clipping lives in `src/lib/maps/map-utils.ts`.

---

## Procedural Realm Engine (UPG v2)

The **Ultra-Fidelity Unified Physical Geography (UPG v2)** vector engine (`src/lib/worldgen/v2/`) generates high-resolution, scientifically accurate fictional world maps:

1. **63,742-Cell Spatial Mesh**: Voronoi mesh (`WorldGraph`) with 5 Lloyd relaxation iterations. Seeds are thinned by `cos(latitude)` density up to the poles (`mesh.ts`), so every seed gives 63,742 cells at the default size, not 100,000, each about 8,000 km². The triangulation and relaxation run in Mercator coordinates, which keep shapes true, so a cell near a pole is about as wide as tall on the globe (a mesh relaxed in longitude and latitude made polar cells north-south slivers, 0.1 wide for 1 tall above 80°). The relief and diagnostic rasterisers triangulate in Mercator too, so their triangles are the mesh's, and they carry the nearest cell's value to each pole. A `MeshCache` reuses the mesh while seed, cell count and relaxation stay the same.
2. **Tectonic Plate Simulation**: Continental/oceanic crust assignment, 2-D linear plate velocity vectors (`tectonics.ts`; no Euler poles), and convergent/divergent/transform boundary classification.
3. **Coastal Hypsometric Damping**: Exponentially dampens coastal land elevation within 8 cells of water (`coastDist <= 8`, `coastlines.ts`), preventing glacial peaks on shorelines:
   $$H_{\text{final}} = H_{\text{raw}} \cdot (1.0 - 0.85 \cdot e^{-0.35 \cdot \text{coastDist}})$$
4. **Unified Hydrology & Biomes**: twelve months of temperature and rain from winds and rain belts that move with the sun (rain shadows, ocean currents, monsoons), priority-queue depression filling, steepest-descent river tracing, and 12 Trewartha climate biomes read from the months.
5. **Vector Synthesis & Export (`export.ts`)**: Merges cell polygons into rings, then Douglas-Peucker decimation → Catmull-Rom spline subdivision (tangent tension 0.35, `SPLINE_TENSION` in `helpers/chaikin.ts`, so small regions do not swell; 2 passes for polygons, 3 for river lines) → harmonic noise perturbation, across all 7 vector layers with shared topology inside the generator. After import the layers are independent rows and `SharedVertex` is not read back.
6. **Status:** Live as the World tab of the world editor and as [World Studio](#atlas-and-world-studio) (both below). The engine runs in a browser Web Worker, never on a web request. `countryCountRange` sets the nation count (its middle, capped by the land available); the capital count follows from it, and the town count from the land (one per 50 land cells, 40 to 300). Worldgen biomes are not stored per cell: the 12 Trewartha biomes reach the database as the `climate` layer, and the bbox-estimated profile still derives agriculture from the layers. Engine internals, generate to fit and the derived baseline: [`src/lib/worldgen/README.md`](../../src/lib/worldgen/README.md).

### World generation (the World tab, Atlas Release A)

- **Who and where.** The realm's founder and officers with the `map` power (`canEditRealmMap`; site admins too) on any realm except Ixnay, not archived: **World** tab of the world editor, opened from `/maps?realm=<slug>&editor=world` (Manage → Map links to it, `src/lib/maps/realm-world-editor.ts`). Site admins design worlds in [World Studio](#atlas-and-world-studio) instead.
- **Controls.** Source: **Preset** (the published presets, [kept in the database](#presets); Earth-like, Ixnay and Eurth to begin with) or **This realm's map** (enabled once the realm's layers have loaded and it has a political layer). Seed with reroll; Continents, Land share, Nations, Temperature (colder to warmer), Rainfall, Development level (Developing, Industrial, Modern); **Advanced**: the continents' southern and northern edge, size spread, islands, polar land in the north and south, an elevation profile (picked from the published presets' curves), rivers, lakes, coast complexity. With the realm's own map the worker rasterises its background and political layers into a land mask and generates the physical layers around its coast, always keeping its borders; the apply writes only the layers the realm has none of (never a land layer; the dry run lists the ones it keeps) and shades the relief from the elevation only when it wrote the elevation; the map decides the land, its shape and its borders, so continents, land share, nations, the latitude edges, size spread, islands, polar land and coast complexity are disabled. Live stats: land share, continents, climate mix, slot count, baseline range.
- **Preview.** The worker returns the layers as JSON strings. The main thread draws background, altitudes, political, lakes and rivers (climate and ice caps only when asked for, as the Studio does) as draft sources of their own under the live layers, hides the live layers they replace, and shows the hillshade as an image source; "Draft" appears in the status bar. A world that keeps the realm's borders has no political layer, so the live borders and country names stay visible. The recipe (seed and controls) is kept in browser storage per realm and regenerates on reopening; a successful apply clears it and a failed one keeps it. Nothing is stored on the server.
- **Apply.** **Use this world** gzips a world bundle (`src/lib/maps/import/world-bundle.ts`: 7 layers, slots with `slotKey` on each political feature, packed cells, seed and params), uploads it to `/api/admin/map-import/upload` (kind `world`; 40 MB route cap, 48 MB of JSON, 20,000 features, 4,000,000 positions, 200,000 cells, 500 slots; stored bundles older than 14 days are pruned by the uploads that follow, hourly, except each realm's latest applied world's) and starts a `world` `MapImportJob` (`world-import*.ts` in `src/server/modules/maps/`): a dry run that lists layers, nations and warnings (hand edits, later imports and nations that lose their border, which the world replaces), then an apply job. The dry run records the realm's map version: if the map has moved by the time of the apply, the apply is refused with CONFLICT ("The map changed since the check") and the tab asks for a new check. The tab resumes a check or apply that was in flight after a tab switch or reload, and Cancel works on a check and on an apply that is still queued.
- **Apply order (preset source).** Guards the person and the lock; takes the rollback snapshot; in one transaction locks the realm's generated countries and then the realm row, retires the previous unowned, unclaimed slots, closes the unowned ones an old claim row keeps (reserved, no land) and creates the new ones unclaimable, with the people scaled to the realm's planet like the land; writes the layers through the realm map writer with `slot_<key>` feature keys linked to their countries; saves `Realm.seed` and `Realm.generationParams` (`{ params, engineVersion, developmentLevel, source }`); opens the slots the founder left claimable; then builds the relief. A failure after the slot transaction restores the snapshot (layers, slots, generation record, built raster layers, climate) in a transaction that locks the new slots, closes them and only then reads who holds them, so a claim filed meanwhile is kept, never deleted with its slot.
- **Apply (realm's own map).** The realm keeps its borders: no political layer is written and no slots are retired. Each political region that has no country gets one, an unowned, claimable nation named after the region.
- **Lock.** Regeneration and apply are refused while any claim on the realm is pending or approved (re-checked inside the apply transaction, so a claim filed mid-job wins). The tab explains this and links to the realm's claims. Rollback is refused once a slot of the world has been claimed. It puts the previous relief, elevation model, Terrain picture and climate back where their files are still on disk (the builds keep two versions). What is gone is queued: the Climate step, or Relief and Climate for an elevation model made from altitude bands. A model made from a generated world's cells is not, as the pipeline has only its bands: **Rebuild relief** makes it again while that world's bundle is still stored (the latest, or up to 14 days old), else an approximate one from the bands.
- **Nation slots.** `Country.worldgen` marks a country made by the generator; `Country.claimable = false` reserves it (claims, open-nation counts, the nation search and realm listings skip it). A claimed slot starts with its territory and the derived baseline (population from habitable land by climate, GDP per capita from the development level varied up to 25% by geography); the realm's nation-defaults table never overwrites worldgen countries. After the apply, slots are ordinary features and countries: the existing border tools merge, split and reshape them; the Properties inspector renames and recolours them (renaming an unowned slot's region renames its nation in the same transaction and regenerates its slug, a CONFLICT when another nation of the realm has the name; a held nation keeps its name) and has a **Claimable** toggle (a slot with an owner cannot be reserved), and **Delete slot** removes an unowned, unclaimed one. Deleting a realm deletes its unowned, unclaimed slots.
- **Output.** Physical layers and nation slots only: no cities, named rivers or lakes, peaks, labels or provinces.
- **Procedures.** `geoEditor.mapImport.{start, job, applyWorld, rebuildRelief, rollback}` (`world` kind) and `realms.map.{worldStatus, worldPresets, worldSlot, setSlotClaimable, deleteSlot}`.

### Relief (hillshade)

The raster layer `relief` (kind `overlay`: over elevation and climate, under the political fill), built by `src/server/modules/maps/realm-relief.ts` from generator cells (a generated world) or from a realm's stored altitude bands, z0 to 5 in lossy WebP, fully transparent tiles skipped, versioned by a hash of the picture (about 500 to 740 tiles, 3 MB). The `/api/map-rasters` route answers a missing relief tile with one cached transparent tile. It is built after a world apply (a failure leaves the world applied and the tab offers **Rebuild relief**, which reuses the world's own cells), by the `relief` step of the realm map pipeline, or by `bun scripts/realms/build-realm-map.ts --realm <slug> --steps relief --apply`, none of which needs a stored pipeline. A **Relief** row in the editor's Layers panel and the `/maps` layer toggles show it (on by default, off while a painted base map is shown unless chosen). Any realm with stored altitude bands (Ixnay among them) can have its relief built from them; the step reports a realm with none as skipped.

### Realm climate

Every realm with land can have twelve months of temperature and rain for each place, generated or hand drawn. **The drawn climate map is law**: nothing here changes a climate zone, and the values shown are bent to agree with the zone drawn at the place. The model, the fitting rules and the Earth score are in [`src/lib/worldgen/README.md`](../../src/lib/worldgen/README.md#monthly-climate).

**Stored.** The `climate` pipeline step (`realm-climate.ts`) writes one file per realm and version, `<MAP_RASTER_DIR>/<realmId>/_climate/<version>.bin` (a 0.5° grid, 720 × 360, 25 int16 a pixel: 12 temperatures, 12 rains, the height; about 13 MB), and records `settings.map.climate` (version, warmth, rainfall). It keeps the current and the previous version, reads the map's layers and writes none. Heights come from the realm's elevation model; a realm with none is flat at sea level. A pixel is land where the background, a political shape or an altitude band covers any of it, so every drawn island has a climate. The warmth and rainfall that bend the model least are searched for; the stored pair stays unless another is clearly better, so a small map edit does not move every temperature. The months are the model's own and are fitted to the drawn zone when read, so editing a zone takes effect without a run.

**When it runs.** By hand in the **Map pipeline** panel on `/admin/maps/realms/<slug>` (step **Climate**, directly after **Relief**), or `bun scripts/realms/build-realm-map.ts --realm <slug> --steps climate --apply`. It also runs after a generated world is applied (and with **Rebuild relief**) and is queued with `relief` after a terrain edit. A failure leaves the map and the previous climate, and the job says so; after a failed relief step no climate is built from the old heights.

**What shows it.**

- **What's here** (`geoCore.getPointInfo`): mean temperature with the coldest and warmest month, rain a year with the wettest month, and a chart of the year (`ClimateChart.tsx`, with a text equivalent). Corrected to the point's height, rounded on the server (whole °C, rain to 10 mm), always worded "about". No rows at sea or without a climate file; if the file can't be read the panel says the climate could not load.
- **Country card**, Land page: "Mean temperature" and "Rain a year", the area-weighted mean over the nation's land pixels, or the nearest land of a nation too small to hold one. A pixel with no zone at its centre takes the zone drawn elsewhere in it, else the nearest within two pixels; Highland has no rule, so its pixels keep the model's months. The rough formula this replaced is gone: without a climate file the rows are left out.
- **Climate check** (the world editor's outline, `geoEditor.climateCheck`, for people with the `map_coastline` power): up to 50 places where the drawn zone had to bend the model far, largest first, with **wetter/drier/warmer/colder than drawn** or **seasons**, and a button that flies there. Nothing is fixed automatically.
- **Legend.** The climate legend shows the colours the realm's map actually draws, on `/maps` and in the editor while **Climate zones** is on; the editor fades the nation colours so the zones can be read. On the Terrain base map the zones are hidden, as before.

**Deploying it (owner).** Do the steps in this order; the site works after each one.

1. No SQL. Deploy as usual. Temperature and rain are missing until step 2, and stored routes keep their old ratings until step 4.
2. Run the **Climate** step for Ixnay, then for Eurth. On `/admin/maps/realms/ixnay`, under **Map pipeline**, leave only **Climate** ticked, press **Dry run**, then **Apply** and confirm. Then the same on `/admin/maps/realms/eurth`.
3. Both factory presets changed. In World Studio (`/admin/maps/studio`), open the **Presets** tab, pick **Ixnay**, press **Reset to factory** and confirm, then **Publish** and confirm. Then the same for **Eurth**. This replaces any draft and any values tuned by hand. Until then a new world is made by the new climate model with the old warmth and rainfall. World Studio drafts saved in a browser by the old engine are dropped.
4. Re-rate the stored transport routes: [Re-rating stored routes](#route-difficulty) below, dry run first.
5. Optional, generated realms only: recalculate nations' stored geo profiles (arable land, dominant climate) so they include every climate zone. The Land page is right without it, and it can move issue events and crisis risk that read those profiles. It is done one nation at a time: in the realm's map editor, select the nation, open **More actions** and choose **Recalculate geo profile** (site admins). The work is queued and done by the `geo-profiles` job, which must be named in `CRON_ENABLED_JOBS`. There is no per-realm call: the call without a nation recalculates every nation, Ixnay and Eurth included.

### Route difficulty

A land route's difficulty (0 to 1) is what the harder direction climbs along 20 points of the line, read from the elevation model, else the altitude bands (`route-difficulty.ts`). The sea counts as 0 m, so a ferry is flat. A road rates the same both ways, and drawn routes and generated networks are rated alike; a canal is rated by its ground too, and sea and air routes keep the generator's fixed values. Where the terrain can't be read, the nation's terrain roughness stands in.

**Re-rating stored routes** (once, on the server; `scripts/migrations/rerate-transport-routes.ts`, details in [`scripts/README.md`](../../scripts/README.md)). Run these in a new shell, from the app's folder, and close the shell afterwards.

1. Load what the web process loads (`start-production.sh` reads the same two files). This prints nothing. The script does not read `.env.production.local` by itself.

   ```bash
   set -a; . ./.env.production 2>/dev/null; . ./.env.production.local 2>/dev/null; set +a
   ```

   This sets `DATABASE_URL`, and `MAP_RASTER_DIR` where those files hold it. If the PM2 app `ixstats-web` sets `MAP_RASTER_DIR` itself, export the same value.

2. Dry run. It writes nothing and prints what each nation's difficulty, cost and upkeep would become.

   ```bash
   bun run db:rerate-transport-routes -- --production
   ```

3. Before applying, check the output. `Database:` must end in `/ixstats`. `Server:` is the Postgres system identifier; it must be the production server's (`docker exec ixstats-postgres sh -c 'psql -U "$POSTGRES_USER" -d ixstats -Atc "select system_identifier from pg_control_system()"'`). Each `heights from` line must name the source you expect for that realm.

4. Apply, and keep the backup file it names.

   ```bash
   bun run db:rerate-transport-routes -- --apply --production
   ```

5. Only to undo, with that file:

   ```bash
   bun run db:rerate-transport-routes -- --restore <file> --production
   ```

6. Undoing a route edit that was made before step 4 brings that route's old rating back. So does publishing a map draft, or restoring a map checkpoint, made before it. After any of these, run steps 2 to 4 again: a route that is already right is not touched.

Routes in private map drafts are left out, and the output says how many: a draft has no elevation tiles of its own.

### Constrained terrain synthesis

A hand-drawn realm (Ixnay) has altitude bands, rivers and lakes but no heights. Left alone its DEM is the band ramp: heights interpolated between each band's limits. Synthesis replaces the ramp with an 8192×4096 grid shaped like a landscape (`src/lib/worldgen/terrain/`, pure): a smooth base field inside the bands, ridged and domain-warped detail on the sphere, the drawn rivers carved as channels, stream-power erosion on the D8 flow graph (coarse at 2048×1024, fine at 8192×4096), then a hard clamp to the bands and a depression fill. The result is stored per realm (`realm-terrain-store.ts`, `<MAP_RASTER_DIR>/<realmId>/_terrain/<fingerprint>.f32.gz`; the folder starts with an underscore so it can never be a raster layer id) and `buildRealmDem` uses it instead of the ramp (`DEM_REVISION` `dem-3`). It is named by a fingerprint of the realm's bands (`bandsFingerprint`: the bands' shapes and properties, the nine zone limits as `rasterizeBands` resolves them, and `TERRAIN_FORMAT_VERSION`): edit a band and the stored grid stops matching, the DEM falls back to the ramp, and nothing stale is ever served. Bump `TERRAIN_FORMAT_VERSION` (`realm-terrain-store.ts`) on any change to the synthesis or format that makes stored grids wrong for the same bands. Two things the fingerprint cannot see, on purpose: rivers and lakes (a grid is about the bands) and the `sharp` build that drew them (a production `sharp` that differs from the dev machine's could move a pixel on a band edge, which stays inside the band tolerance of 0.5 m).

**Owner rulings:**

- Priority is bands, then coast, then rivers. A band limit is never broken (except by listed conflicts); rivers bend to fit, and a river drawn uphill across bands is a listed conflict, not carved.
- An enclosed lowland with no lake is an endorheic basin: it stays a basin, is listed, and is not carved open through a higher band.
- Heights of a band-made DEM are approximate: the readout rounds to 100 m ("about 2,300 m") on the server.
- No invented sea floor: the sea stays the shipped shelf, slope and abyss (`addSeaFloor`); synthesis shapes land only.
- Synthesis runs offline on the dev machine, never on the production box. A full run is about 20 s but needs 2 to 3 GB of memory (measured peak RSS 2.5 GB on the bench world, 3.0 GB on Ixnay; the design spec estimated 1 GB), which is too much to take from the live server.

**Runbook** (a realm's grid is made again whenever its bands change):

1. If the bands changed in production, refresh the local database from production first, so the local bands and their fingerprint are the production ones.
2. On the dev machine: `flock /tmp/claude-1000/ixstats-heavy.lock bun scripts/realms/synthesize-terrain.ts --realm <id|slug> [--out data/terrain-synthesis] [--seed N] [--coarse 2048] [--fine 8192]`. It writes `<realmId>-<fingerprint>.f32.gz` and `<realmId>-<fingerprint>.report.json` (quality, timings, every river conflict, every basin) to `data/terrain-synthesis/` (git-ignored) and prints the quality line, the conflict and basin counts and the peak RSS. It refuses to run with `NODE_ENV=production`. The report's conflicts and basins are the list to fix in the map editor.
3. Copy the `.f32.gz` to the server (about 20 MB for Ixnay).
4. On the server: `bun scripts/realms/apply-terrain.ts --realm <id|slug> --file <path> --dry-run`. It decodes the file (a bad file is refused with the decoder's message), checks it is 8192 wide like the DEM grid (a grid of another width, such as one made with `--fine 4096`, is refused: the DEM would ignore it), checks it is this realm's, and recomputes the fingerprint of the realm's bands on that database: when it differs from the file name's, it refuses ("the bands changed since this grid was made; rerun the synthesis on a fresh copy"). Nothing is written by a refusal or by `--dry-run`.
5. Without `--dry-run` it stores the grid and rebuilds the DEM (`buildRealmDem(db, realmId, { bands: true })`), then prints the new DEM version and invalidates the realm's map. A deploy that brings `dem-3` also needs the relief step re-run once per realm (`bun scripts/realms/build-realm-map.ts --realm <slug> --steps relief --apply`) so every DEM is rebuilt at the new revision; a realm with no stored grid gets the band ramp until its upload.

**Before running it in production.**

- **Disk.** The `dem-3` bump rebuilds every realm's DEM (about 2,700 tiles each, Web Mercator and flat), and a realm keeps its current and previous version. Run `df -h /` first. Measured on Ixnay: one version directory is 97.3 MB (`du -sb`, 2,730 tiles), so a realm needs about 100 MB more while it builds (the new version is written beside the old, then moved in) and settles at about 200 MB with the previous version; multiply by the number of realms with bands or cells. A full root disk stops Postgres in recovery mode (`FATAL: the database system is in recovery mode`, the 2026-06 incident in the root `CLAUDE.md`, "Disk Space Monitoring & Server Alerts"), so keep the disk monitor's 85% warning in mind and free space before, not after.
- **`MAP_RASTER_DIR`.** Export the same value the web process uses before running `apply-terrain.ts` or the relief step. Without it the scripts write under `./data/map-rasters`, where the web process does not read, and the realm keeps its old DEM. The files and folders must be readable by the web process's user (write the tree as that user, or `chown`/`chmod` afterwards).
- **Rollback.** To go back to the band ramp for a realm: delete `<MAP_RASTER_DIR>/<realmId>/_terrain/*.f32.gz`, then re-run the relief step (`bun scripts/realms/build-realm-map.ts --realm <slug> --steps relief --apply`). The DEM plan finds no grid, builds the ramp and records its version.

**How drawn rivers are read.** Ixnay's rivers are closed outlines, up one bank and down the other; each part whose last vertex is its first becomes its centreline (`ringCentreline`: split at the two farthest vertices, both banks resampled by arc length and averaged, seam-aware) before it is oriented and carved. A run into a higher band shorter than 15 km (`BLIP_KM`, along the river) that comes back to the level it left is a drawing blip, not a conflict: it stays in the channel and is carved flat at its band's floor. Any longer uphill run is a listed conflict.

**Bench** (`flock /tmp/claude-1000/ixstats-heavy.lock bun scripts/perf/terrain-bench.ts`, no database): bands from a generated Eurth-preset world (seed 7) banded by `ELEVATION_ZONES`, no rivers or lakes (clean input), 2048 then 8192. One run on the dev machine: 17.6 s wall (coarse 4.2 s, fine 10.0 s, finish 3.4 s; the limit is 10 minutes), band match 100.000% of 10,180,981 scored land pixels (acceptance 99.5%), 0 pits outside outlets, 0 conflicts, 43 endorheic basins, RSS 446 MB before synthesis (the generated world and the drawn bands) and 2,509 MB peak. Memory varies a few hundred MB between runs.

**Ixnay and Eurth** (local dev, `synthesize-terrain.ts --realm <slug>`, seed 1, one run each, with the whole-branch gate). Eurth's drawn layers are in the local `ixstats` database; the `ixstats_wv1` clone has none, so the Eurth run read `ixstats` (`DATABASE_URL` pointed at it; the script only reads).

| | Ixnay | Eurth |
| :-- | :-- | :-- |
| Input | 4,068 bands, 1,429 river lines, 350 lakes | 1,078 bands, 872 river lines, 62 lakes |
| Land pixels scored (8192 wide) | 5,977,068 | 9,113,065 |
| Band match | 100% | 100% |
| Land pixels above their ceiling (tolerance included), max overshoot | 29,206, 0.50 m | 20,257, 0.50 m |
| Pits outside outlets | 0 | 0 |
| River in valley | 0.972 | 0.930 |
| Timings (coarse, fine, finish) | 4.8 s, 11.5 s, 2.9 s (19.2 s) | 4.1 s, 9.8 s, 3.5 s (17.4 s) |
| Finish fill | 2.6 s | 3.2 s |
| Peak RSS (before synthesis) | 3,006 MB (614 MB) | 3,130 MB (589 MB) |
| River conflicts (rivers) | 447 (226) | 30 (25) |
| Conflicts under 10 km, 10 to 30, 30 to 100, 100 and over | 28, 226, 138, 55 | 5, 11, 8, 6 |
| Endorheic basins | 323 | 6 |
| Basins under 100 px, 100 to 1,000, 1,000 to 10,000, 10,000 and over | 99, 179, 44, 1 | 0, 2, 3, 1 |

Conflict length is measured along the reported segment (pixel centres, metres per degree from `kmPerDegreeLat/Lng`); every conflict is `uphill_band`. Ixnay's longest are 972, 782 and 550 km, Eurth's 446, 358 and 347 km. The largest basin is 14,955 px on Ixnay and 14,105 px on Eurth (the median is 214 and 1,905). These are the editor's fix lists.

**Finish fill cost.** The finish fill (the last depression fill, which can split a solid ceiling-flat region into many basins) takes 2.6 s on Ixnay with 323 basins, 3.2 s on Eurth with 6 and 3.0 s on the bench with 43. It does not grow with the basin count (the realm with 54 times fewer basins is slower) and tracks the land area instead (about 0.35 to 0.43 microseconds per land pixel), so there is no sign of a quadratic rescan.

**Applied.** `apply-terrain.ts --realm ixnay` on local dev (`ixstats_wv1`): the dry run passed, the real apply stored the grid and moved the realm's DEM from `a8ce38c605190383` to `1fd51f221731f523` (2,730 tiles), after the final-review fixes (the fingerprint now covers the format version and zone limits, so Ixnay's is `653245b2055eeaca`; the depression fix and the fingerprint change did not move the quality numbers above). "Band match 100%" forgives 0.5 m over a ceiling (`CEILING_TOLERANCE`, what lets a flat at its ceiling drain), so the report and the synthesize output also give the land pixels above their ceiling and the largest overshoot; it never passes 0.5 m. Eurth was synthesized again with the fixes and not applied; its file is `data/terrain-synthesis/cmumwf1oo0000f9jzf3scbcw9-231cfde4e79fb648.f32.gz`, with the same numbers as the table.

**Phase 4 notes** (carried, not built):

- Reuse one flow workspace across erosion iterations: each iteration allocates and frees about 1.1 GB of typed arrays at 8192×4096.
- `describeBasins` needs only the receiver array and the stack of the flow graph, not the whole of `buildFlow`.
- `PixelHeap` could be preallocated (the flood heap is sized to the pixel count already; the pending heap grows by doubling).
- The terrain file decode copies the body into a new `Float32Array`; a zero-copy view over the inflated buffer would save 134 MB at 8192×4096.
- Thermal erosion and stream power on the polar rows degenerate (a pixel is a sliver of a few metres across), which matters for generated worlds with polar land.
- Rivers and lakes are not in the fingerprint (spec ruling 6): moving a river does not invalidate a stored grid.

## Atlas and World Studio

Two admin surfaces, built on one `atlas` tRPC router (`src/server/api/routers/atlas/`: `studio`, `presets`, `jobs`, `realms`, `health`). **Atlas** (`/admin/maps`) is the admin home for every realm's map. **World Studio** (`/admin/maps/studio`) is the full-screen tool for designing worlds. Both are for site admins only: the admin layout guard, the edge check in `src/proxy.ts` and `adminProcedure` on every `atlas.*` procedure. Founders reach presets only through `realms.map.worldPresets`.

### Routes and access

| Route | Page | Notes |
| :-- | :-- | :-- |
| `/admin/maps` | Atlas (`AtlasPanel`, `src/app/admin/maps/_components/atlas/`) | `?importJob=<id>` opens the import wizard on that job |
| `/admin/maps/realms/<slug>` | A realm's page (`AtlasRealmPage`) | |
| `/admin/maps/studio` | World Studio (`WorldStudio`, `src/components/maps/studio/`) | Full screen: in `FULL_SCREEN_PATHS` (`src/app/admin/layout.tsx`) and `CHROMELESS_PREFIXES` (`src/lib/navigation/app-sections.ts`); no sidebar entry. `?fit=<slug>` opens it on the fit source for that realm. Below 900 px it shows a notice and mounts nothing else |
| `/admin/maps/editor`, `/admin/maps/style-editor` | The world editor and the style editor | Unchanged. The editor's sandbox mode (`?sandbox=1`) is gone |

### World Studio

A top bar (Back to Atlas, preset picker, seed with reroll, draft status), a parameter rail on the left, the map in the centre and four inspector tabs on the right: Layers, Calibration, Presets, Ship.

- **Rail.** Every `WorldGenParams` field except the seed, grouped by the stage that reads it (Mesh, Land, Climate, Nations, Output; `STUDIO_GROUPS` in `src/lib/worldgen/studio-fields.ts`), each with its range, the preset's value and a reset, and a Reset group per group. Ranges are a hand table pinned to the zod schema in `world-bundle.ts` by a test. Sliders commit on release (and once per key-press burst), never on every drag tick. Picking another preset while the parameters differ asks first.
- **Source.** A preset, or **Fit to a realm's map** (any realm with a political layer, Ixnay included). The fit source generates around the realm's background and political layers with its borders kept, as the founder's "This realm's map" does; the fields the map decides are disabled ("Set by the realm's map"). The recipe is kept in browser storage per user (`studio:<clerkUserId>`, versioned with `ATLAS_ENGINE_VERSION`); opening the Studio writes nothing.
- **Countries on the map.** Clicking a generated country opens a card over the map with its name, area, population and income per person (its nation slot); a click on the sea, Close or a new world clears it. A world fitted to a realm keeps the realm's borders and has no countries of its own to click.
- **Layers tab.** The map's **Projection**: **Globe** (the default; as on the world map, it turns flat Mercator once zoomed in) or **Flat** (Mercator, which stretches land near the poles). Then political, relief, land, elevation, rivers, lakes, **Ice caps** (on to begin with) and **Climate zones** (off): climate and ice are opt-in draft layers, so the founders' preview is unchanged. The diagnostic buttons and their legend are here.
- **Generation** runs in the browser worker, on release, restarting from the first stage the change touches. A change made while a run is still in flight waits for it: the newest request is queued (a newer one replaces an older queued one) and goes to the same worker when the run answers, so its stage cache is kept and the change restarts from the stage it touches (for example 0.2 s from climate), not from the mesh. Three quick key taps on a slider therefore cost one extra run, not three fresh workers. The overtaken run's answer is dropped; cancel and reset end the worker and clear the queue; the 30 s timeout ends the worker too, and if a newer request is queued it starts on a fresh worker (the fit layers are sent again) instead of being dropped, else the run fails. The status line shows the stage it restarted at and the time (for example "Draft · 0.4 s from climate"), "Out of date" while a newer run is ahead, and Retry after an error. The last good world stays on the map.

### Staged generator

`generateWorldStaged` (`src/lib/worldgen/v2/index.ts`) runs the generator as five stages over a `StageCache` (`v2/stages.ts`). A changed field restarts at the first stage that reads it (`planRestart`); earlier stages come from snapshots of the graph arrays that later stages mutate, held in the worker. Every stage seeds its own random stream from `seed + offset`, so a restarted run equals a full run; a test pins that for each stage, both seeds and both presets, with and without a land mask. `generateWorld` is a full run of the same code. A restart that throws is run again in full once; a failed first run is not repeated. The founders' World tab uses the same worker, so its changes restart the same way.

| Stage | Reads | Target | Measured (one run) |
| :-- | :-- | :--: | :--: |
| mesh | `seed`, `cellCount`, `lloydIterations` | 1000 ms | 646 ms |
| land | `seed`, `plateCount`, `continentCount`, `continentLatitudeRange`, `continentSizeVariance`, `islandShare`, `polarLand`, `oceanPercentage`, `terrainRoughness`, `coastlineComplexity`, `hypsometry`, the land mask | 600 ms | 273 ms |
| climate | `temperatureOffset`, `precipitationScale`, `riverDensity`, `lakeCoverage`, `hasRivers`, `hasLakes` | 400 ms | 167 ms |
| nations | `seed`, `countryCountRange`, `useMarkovNaming`, keep-borders | 250 ms | 55 ms |
| output | `hasIcecaps`, `developmentLevel` | 200 ms | 37 ms |

The rail lists `developmentLevel` under Nations; the generator reads it only after export, so it restarts at output. Snapshots hold one copy per stage at most: 17 bytes per cell for land, 48 for climate, and the finished graph (52) for nations, so at 66,626 cells 1.1, 3.2 and 3.5 MB. The worker also keeps one rasterised land mask per `maskKey` (`<realm slug>:<mapVersion>`); without it every request on Ixnay would pay 166 ms to rasterise again.

### Presets

`WorldPreset` (`world_presets`: slug, name, description, `sortOrder`, `builtIn`, `publishedVersionId`, `draftVersionId`, `archivedAt`) and `WorldPresetVersion` (`world_preset_versions`: `params`, `note`, `createdBy`, `publishedAt`, `updatedAt`) replace the code-only presets. Logic in `src/server/modules/maps/world-presets.ts`.

- **A recipe, never a seed.** `params` is a `Partial<WorldGenParams>`; a `seed` key or any unknown key is rejected at the router and again in the module.
- **Built-ins in the database.** Earth-like, Ixnay and Eurth are seeded idempotently on first read from `WORLD_PRESETS` (fixed ids, `skipDuplicates`; no deploy step). `WORLD_PRESETS` stays in code as the factory defaults, test fixtures and the fallback when the presets cannot be read. Built-ins can be edited and published like any preset, cannot be archived, and have **Reset to factory**.
- **Draft, publish, versions.** Saving writes the draft version (in place; a draft published meanwhile starts a new one, so a published version is never rewritten). **Publish** makes the draft the published version. **Versions** lists the published ones; **Restore** makes a new draft from one, replacing any existing draft, and so does Reset to factory. Presets can be created, renamed (the slug stays), reordered and archived; the Presets tab lists the archived ones behind **Show archived**, each with **Restore**, which brings it back as it was (`atlas.presets.archive` with `archived: false`).
- **`atlas.presets.*`:** `list`, `create`, `rename`, `reorder`, `archive`, `saveDraft`, `publish`, `versions`, `restore`, `resetToFactory`.
- **Founders see only published presets.** `realms.map.worldPresets` takes the realm (`realm`) and, for the realm's map editors only (the same check as `worldStatus`: Ixnay is refused for everyone, and an archived realm for its founder and officers, while a site admin still passes there), returns the unarchived presets in order with their published params. A refusal (a client error) is not retried; any other failure is retried once before the built-ins stand in. A draft changes nothing for founders until it is published. The founder's recipe stores the preset slug (recipe version 2; version 1 is still read); an unknown, archived or unpublished slug falls back to Earth-like. The preset's params are merged under the control-derived ones, so tuned fields the founder has no control for (`terrainRoughness`, `hasIcecaps`) still reach the generator. The preset picker is a segmented control for up to three presets and a select (same accessible name) beyond that, so a fourth published preset is never clipped; the elevation-profile control in the Advanced section is the same picker. While the presets load the World tab waits; if the query fails the built-ins stand in and the recipe is not saved.

### Calibration

`measureWorld` (`src/lib/worldgen/measure-world.ts`) is one pure sampler on a 0.5° grid (720 × 360, cos(lat) weights), the method the presets were tuned with. It returns `landShare`, `hypsometry` (nine shares of land), `climate` (shares of the classified land over the seven Trewartha groups, plus `unclassifiedShare`), `nations` (count, median and p90 area) and `coastlineKm` (ring edges not shared by two rings).

- **Generated world.** The worker measures it (`measure` query, once per world; about 100 ms).
- **A realm.** `atlas.studio.realmMeasures({ realm })` (id or slug; Ixnay is `default` or `ixnay`) reads the `geometry` JSON of the active background, political, altitudes and climate rows (never `geom_postgis`, which is wrong for rows crossing ±180°), measures them and caches the result by map version (`realm-calibration.ts`: 64 entries, one hour, key `realmId:mapVersion` plus the realm's `radiusKm` and `climateKey`; concurrent reads of one version share one load). More than 50,000 features, an unknown realm or a realm with no rows returns `{ ok: false, reason }`, never cached. Ixnay measures in 655 ms cold and 3 ms from cache on the clone.
- **Climate encodings** are normalised to Trewartha groups in this order: `properties.code` (Trewartha or Köppen), `biomeId`, `climateId` or colour through the realm's `climateKey`, then nearest colour.
- **Tab.** Compares the world with up to two realms (Ixnay and Eurth to begin with): each figure side by side with the gap, bars for land by elevation and for the climate mix, and one distance per realm from 0 (the same) to 100 (the mean of five equal parts: land share, hypsometry, climate, nations, coastline). A world made on the fit source has no nations of its own, so its distance drops the nations part and is the mean of four. A Studio apply refreshes the applied realm's figures at once; they are otherwise kept for a minute. A realm that cannot be measured says why in its column; the others still show.

### Diagnostics

The worker draws a diagnostic from the world it holds, so toggling one never regenerates: **Height**, **Temperature**, **Rainfall**, **River flow** and **Cells** as images (`diagnostics.ts`; 2048 px wide, warped to Web Mercator rows like the relief, shown one at a time under the relief), each with a legend (temperature fixed at -30 to 38 °C, rainfall 0 to 4500 mm a year, flow on a log scale over this world's rivers, height from the nine elevation zones), and **Nation seeds** (each nation's capital cell) as points. They are raster images, so there is no hover. Queries (`diagnostic`, `seeds`, `render`, `measure`) are routed by their own request id; one in flight is rejected ("The world changed before the answer came") when a newer generate starts, and the Studio asks again for each new result.

### Exports

The Ship tab's **Export** section:

- **GeoJSON**: one zip with a file per layer (`background`, `altitudes`, `climate`, `political`, `rivers`, `lakes`, `icecaps`; `political` is absent when the map's borders were kept, and `icecaps` when the world has no ice caps), written by a small store-only zip writer with CRC32 (`src/lib/worldgen/zip-store.ts`, no dependency). Named `world-<preset>-<seed>.zip`.
- **PNG**: an equirectangular render (`render-png.ts`, `raster-draw.ts`) at 2048, 4096 or 8192 px wide: ocean, land by height band, optional political fills and borders, relief, ice caps, lakes and rivers. Ice caps are drawn only when the world has them (`hasIcecaps`): every cell of the ice cap layer (`ICE_CAP_BIOME` in `v2/config.ts`, the one predicate `export.ts` and the render both use, so polar sea ice is drawn as on the Studio map), in the Studio map's ice fill (`#f0f4f8` at 70 %), over the land and under the lakes. Drawn in the worker and encoded with `OffscreenCanvas.convertToBlob`; named `world-<preset>-<seed>-<width>.png`. Composing 8192 px takes about 0.8 s with politics (0.5 s without). 8192 × 4096 is over iOS Safari's canvas limit (about 16.7 MP), so a failure there is shown inline with a suggestion to try a smaller width. Only a failure to encode the image says so: 8192 px suggests 4096, 4096 px suggests 2048, and 2048 px says "Your browser could not make the image." (`pngFailureText` in `world-export.ts`). A render outrun by a newer world says "The world changed while the image was being made. Try again.", and any other failure shows its own message. Download PNG is off while the generator is generating or in the error state.
- A failed export shows an inline message and downloads nothing (the zip failing says "The files could not be made.").

### Applying a world

The Ship tab's **Apply to a realm** section.

- **Any realm except Ixnay** goes through the founder flow unchanged (check, diff, apply, claim lock, owned and claimed nations protected, map-version guard), as an admin. A world made on the fit source can only go to the realm it was fitted to.
- **The admin layer choice.** Ticking physical layers (elevation, climate, rivers, lakes, ice) sends `options.layers` with a `world` import fitted to the realm's own map (`source: "realm-map"`, `fittedMapVersion` required). It is the only way to write to Ixnay (a world without `layers` on Ixnay is refused), and it is for site admins (a founder or officer sending `layers` gets FORBIDDEN). Only the ticked layers are replaced; a ticked layer the world has none of (the world in view was made with its switch off, or it came out empty; the ticks follow the world in view, not the rail, which may be ahead of it until the world is made again) is refused with a message rather than allowed to remove the realm's, and the tick is disabled with the reason; land, borders and nations are never written, no slots are created or retired, `Realm.seed` and `Realm.generationParams` are untouched, and the claim lock does not apply (`atlas.studio.applyStatus({ realm, layers })` reports it). Relief is rebuilt from the world's cells only when elevation is ticked. The check reports `chosen` and lists the realm's other layers as kept; rollback restores the ticked layers from the usual snapshot, and leaves the relief, elevation model and Terrain entries alone unless elevation was ticked, so rolling back a climate-only apply does not touch relief. The same choice works on any realm with the fit source. With no layer ticked on a realm other than Ixnay, the apply is the founder's realm-map apply: only layers the realm does not have yet are added and its own are kept, and a claimable nation is created for each region that has none. This mode has no slot transaction: it relies on the early map-version check and the realm's job lease, so a physical-layer edit racing the apply can be overwritten.
- **Relief on Ixnay.** `rebuildRelief` works on Ixnay for site admins, building from its altitude bands (all 4,068 of them: the band read had stopped at 1,000 rows).
- **New realm from a world.** `atlas.studio.createRealm({ name, slug })` makes the realm as `status: "draft"`, `visibility: "unlisted"`, owned by the admin, with its forum categories (the slugs `ixnay`, `ixworld` and `default` are refused). The Studio then runs the normal check and apply on it with one more **Use this world**: two actions (Create realm, then Use this world), plus the usual Apply in the review that follows, preset source only. A failed apply leaves the draft realm in place, listed in Atlas with the failed job. The admin hands the realm over later through the realm admin.
- **Snapshots read every row.** `captureMapSnapshot`, the world-import diff and the other import, apply and rollback reads had no `take` and Prisma's guarded client capped them at 1,000 rows, so a rollback of a layer with more rows than that restored only part of it. They now take 50,000, and the map-import test fake caps an unbounded `findMany` at 1,000 so a missed read fails a test.

### Atlas

`/admin/maps` has a header (**World Studio**, **Import a map**), a health strip and four tabs: **Realms** (default), **Jobs**, **Edit queue** and **Map style**.

- **Health strip** (`atlas.health.summary`): running and queued jobs, failed jobs in the last 24 hours, the size of `MAP_TILE_DIR`, `MAP_RASTER_DIR` and `MAP_IMPORT_DIR`, and the last run of the `map-tiles`, `geo-profiles` and `map-import` cron jobs (from `CronRun`; "Never ran" when there is none). Each folder walk has a 1.5 s budget, is cached 10 minutes per folder in process (requests that arrive during a walk share it), and shows "Not measured" (or "or more", when it skipped unreadable folders) instead of blocking. Each item switches to the tab that explains it.
- **Realms tab** (`atlas.realms.overview`, six queries whatever the number of realms): per realm, status, layers present of 7, relief (built, missing, failed, or unknown when the folder check ran out of its 1.5 s budget), linkage (political features linked to a country over all), nations (total, owned, open, reserved), pending claims, last job, and flags for problems (missing layers, relief missing or failed, last job failed, unlinked features, countries with invalid stored geometry). Sortable, filterable by status and by "Has problems". The old statistics tiles are these per-realm figures. A row opens the realm page.
- **Realm page** (`atlas.realms.get`): the figures, the ten most recent jobs (read through `atlas.jobs.list`; `get` returns none) and the actions **Open in editor**, **Open in Studio** (`?fit=<slug>`), **Rebuild relief**, **Run steps** (`MapPipelinePanel`, moved here; the founder's Manage page keeps its own), **Roll back last import** (disabled unless the realm's latest import is in place with a snapshot) and **Refresh caches** (`atlas.realms.refresh`, which calls `invalidateRealmMap` and returns the new map version). Rebuilding and rolling back ask first; the roll back text says what any import wrote is undone (layers it wrote go back, features it created are removed, nations or slots it made are removed), not borders only. `/admin/realms` → Map has a link per realm instead of the old pipeline tab.
- **Jobs tab** (`atlas.jobs.list`, `get`, `retry`, `cancel`, `rollback`): every `MapImportJob` of every realm (imports, world checks and applies, pipeline runs), newest first, filterable by realm, kind and status, with a detail sheet (stage, progress, error, result summary). It polls every 5 s while a job is queued or running.
  - **Cancel** is offered for a queued job and for a running one except a world apply; pipeline runs go through `cancelMapPipelineRun`, the rest through `cancelMapImportJob`.
  - **Retry** is offered for a failed job whose input still exists: the upload (analysis, world check, world apply) or the parent analysis's result file (the apply of a PNG, SVG or GeoJSON import); otherwise the sheet says why not. It starts a new job with the same inputs, requested by the acting admin: an analysis or a world check again; an apply from its stored analysis; a **world apply as a new world check** from the same upload with the options (`layers` included) and `fittedMapVersion` of the check it was queued from, so it fails if the map has moved since; a pipeline run with its stored options. A retry is refused while another job of the realm on the same upload is queued or running ("A job for this file is already running"; a pipeline run has no upload, so the test is the same realm and kind), so a double click makes one job. A retry runs the same guards as a first run (archived realm refused; for a world, `assertWorldImportAllowed`: Ixnay without `layers`, or a pending claim, is refused). The new job is then continued from the UI: a retried **analysis** opens the import wizard on it (the Atlas page opens its wizard card; from a realm page it goes to `/admin/maps?importJob=<id>`), and a retried **world check** opens in the detail sheet, where **Apply this check** (offered by `atlas.jobs.get`'s `canApply`: a succeeded world check with no apply job) shows the check's result figures, asks, and calls `geoEditor.mapImport.applyWorld`, which runs every guard again; the sheet then follows the apply job.
  - **Roll back** is offered where the job's import is the realm's latest in place with a snapshot (the confirm text describes any import, not only borders).
- **Edit queue** is the existing `EditQueuePanel`. **Map style** embeds the style editor (the Maputnik frame, `StyleEditorFrame`) at a fixed height, with **Open full screen** to `/admin/maps/style-editor`. **Save to maps** stores only what differs from `src/lib/map-styles/standard.json` per layer (paint, layout, zoom range; `map_style_overrides`), after MapLibre's validator accepts the result; every map reads it once per page from the public `/api/maps/style` (`loadMaplibre`) and falls back to the built-in style. Map code that sets a style property itself asks `editedStyle()` first; a realm's own palette still wins. Added or removed layers are not stored.
- **Import a map** opens `RealmMapImportWizard` (the admin picks the realm) in an inline card.

### Removed

`WorldStudioPanel`, `PipelineWizard` (Quick Update and the layered SVG pipeline), `LayeredSvgPipeline`, `SvgUploadManager`, `SvgProcessingDialog`, `SvgPreviewMap`, `MapSettingsTab`, `MapStatsDashboard`; the procedures only they called (`geoAdmin` SVG uploads and commits, `geoEditor.runPipeline` and `importPipelineResult`, `geoCore.getLayerInfo` and `getMapStats`) and `src/lib/maps/map-pipeline.ts`; `/api/admin/upload-svg`; the editor sandbox (`WORLD_SANDBOX_HREF`, `isWorldSandbox`, the `sandbox` prop chain and recipe scope) and `WorldCalibration` with its fixed reference table; and the models `ProceduralWorld`, `WorldTemplate` and `Realm.templateId`.

---

## Runtime Requirements

- **PostGIS geometry triggers.** The spatial SQL reads `geom_postgis`, which triggers fill from the GeoJSON columns of
  `map_layers`, `subdivisions`, `cities` and `points_of_interest`. `db push` cannot create triggers, so they live in
  `prisma/migrations/20261007_map_geometry_sync_triggers.sql` (idempotent, with a backfill). `db:bootstrap` applies
  it; on an existing database run it by hand after `db push` (see the deploy runbook).
- **Atlas Release 0 migration.** `prisma/migrations/20261021120000_atlas_r0/migration.sql` (idempotent, hand-written; `db push`
  does not run it) adds `realms."mapVersion"`, the `country_geom_sync` trigger that keeps `"Country".geom_postgis` in step
  with `geometry` (plus a backfill of countries written before it), and the `atlas_country_union()` function behind a
  nation's outline. Apply it by hand after `db push` (the file's header has the command).
- **Atlas and World Studio migration.** `prisma/migrations/20261023120000_atlas_studio/migration.sql` (idempotent,
  hand-written) creates `world_presets` and `world_preset_versions` and drops `procedural_worlds`, `world_templates` and
  `realms."templateId"`. Unlike the two above it runs BEFORE `db push`: `db push` without `--accept-data-loss` refuses
  to drop the non-empty `procedural_worlds`. `scripts/deploy-production.sh`, `start-development.sh`,
  `scripts/refresh-local-db.sh` and `scripts/setup/bootstrap-dev-db.ts` run it before their push.
- **`MAP_TILE_DIR`.** The vector tile cache lives under it (`<MAP_TILE_DIR>/<realmId>/f<format>/<version>/<layer>/<z>/<x>/<y>.pbf`);
  unset, it is `data/cache/map-tiles` under the process's working directory (gitignored). Two processes serve or
  render tiles: the web app (which also serves maps.ixwiki.com, its `/maps` page) and the cron worker (`ixstats-cron`).
  Their working directories differ, so production sets `MAP_TILE_DIR` to one folder outside the repository and `data/`
  for both; otherwise each fills a folder of its own, and the cron job pre-renders into one that nobody reads.
  See [Map delivery](#map-delivery-atlas-release-0).
- **Realm-scoped spatial SQL.** Realms share one coordinate space. Every raw join on `map_layers` matches the realm of
  what it measures (`ml."worldId" = <country>."realmId"`); `getTerrainAtPoint` / `getTerrainForArea` take a required
  realm, and a country's border by id comes from `COUNTRY_BORDER_SQL` (`src/lib/maps/geo-validation.ts`).
- **Upload limits.** Map images decode through a 64-megapixel limit (`MAX_PNG_PIXELS`, `png-realm-map.ts`), checked
  from the header before any pixels are decoded; province imports cap their content at the pipeline's 25 MB, the map
  import's upload route (`/api/admin/map-import/upload`) at 40 MB, and the upload routes refuse an oversize body by its
  Content-Length before parsing it.
- **Planet figures.** The radius and degree → km factors (6371 km, 111.32 / 110.574 km per degree) live in
  `src/lib/maps/planet.ts`; its helpers take an optional radius, and a realm's own radius (`Realm.settings.map.radiusKm`)
  scales its areas and distances (see [Realm maps](#realm-maps)).
- **Ixnay only.** The 56.1842° prime meridian, the home view and the R shortcut follow `mapHomeCenter(ixnay)`;
  other realms' maps centre on the origin with no meridian line. The style editor's preview sources
  (`/api/maps/editor-source/[layer]`) are admin-only and serve one realm (`?realm=`, Ixnay by default).

- **MapLibre web worker.** MapLibre 6 finds its worker next to its own module, which is a bundled chunk under Turbopack, so `src/lib/maps/load-maplibre.ts` points it at `/maplibre/maplibre-gl-worker.mjs`. `scripts/setup/copy-maplibre-worker.mjs` copies that file and `maplibre-gl-shared.mjs` into the gitignored `public/maplibre/`; it runs from `postinstall`, `build`, `build:fast` and `start-development.sh`. If the files are missing, every map stalls with "Worker failed to load".
- **Direct dependencies.** Map code imports individual `@turf/*` packages (`@turf/intersect`, `@turf/union`, …). Each one is declared in `package.json`; an import of a package that is only a transitive dependency resolves under a hoisted `node_modules` but fails ("Module not found") under isolated installs.

## Realm Maps

Every realm has its own map (`MapLayer.realmId`), shown in IxWorld's viewer with the realm's data. Site admins, the
founder and realm officers with the `map` power edit it (`canEditRealmMap`, `realmMapAccess`; Ixnay stays with site
admins); `Realm.settings.map` holds its planet radius, default view, base image, attribution and georeferencing; the
realm's map pipeline builds its art, physical layers, labels and flags; and realm labels, name matching and multi-region
nations work per realm. The detailed doc is [realm-maps.md](realm-maps.md): the pipeline runbook (§1 to §7) and
[editing and viewing a realm's map](realm-maps.md#8-editing-and-viewing-a-realms-map) (§8: who edits, map settings,
planet radius, viewer, realm labels, name matching, what is not done yet).

### Flat maps: Plate Carrée (2026-11-08)

MapLibre 6 draws only Web Mercator and the globe. Mercator swells areas toward the poles and cuts everything past ±85.05°, so flat maps are drawn in Plate Carrée (equirectangular), the projection realm art is made in, through a "carrier" latitude (`src/lib/maps/flat-projection.ts`): each point goes to MapLibre at `atan(sinh φ)`, which Mercator draws at y = φ. Longitude is untouched, so world copies, the antimeridian and tile columns work as before; the poles land at ±66.51° in carrier terms and nothing is lost.

- Data and camera targets go in through `toCarrierGeoJSON` / `toCarrierLngLat`; pointer and camera reads come back through `fromCarrier`. `clampFlatCenterLat` (via MapLibre's `transformConstrain`) keeps the view from passing a pole, and `flatWorldCoverZoom` fits the 2:1 world to a box.
- Converted: `CoordinatesMapEmbed` (wiki coordinates and the front-page hero), the country map embed (`embed-map-layers.ts`), `MapPickerModal`, WikiOS `MapCoordsModal`, and the realm hero map with its SVG face (`realms.map-face.ts` projects with `+proj=eqc` on the Mercator sphere; the ±75° band stays as framing).
- `/maps` flat mode (Halo's Settings → Map → Projection → Flat, or <kbd>P</kbd>; `ProjectionMode` "mercator" underneath) and World Studio's Flat switch go through the flat-map adapter (`src/lib/maps/flat-map-adapter.ts`), installed on each map at creation (`map-engine.ts`, `useStudioMap`). While flat it converts at the map's own API, so callers keep true coordinates: `project`/`unproject` (and with them every event's `lngLat`, markers and popups), `getCenter`/`getBounds`, `jumpTo`/`easeTo`/`flyTo`/`fitBounds`/`cameraForBounds`, GeoJSON `addSource`/`setData`, queried features' geometry (lazily), and image corners (`addSource`, `updateImage`). Only the outermost call converts (MapLibre nests `jumpTo` in `easeTo`). Switching re-pushes every GeoJSON source's last true data, keeps the view in place and tells `onFlatModeChange` listeners. Not converted: `updateData` diffs, blob-URL data (World Studio's draft converts its own layer JSON), tile sources.
- Tiles for flat maps: vector tiles at the layer key `<layer>.flat` (`/api/map-tiles/…/rivers.flat/z/x/y`; `ST_Transform` to `+proj=eqc` on the same tile envelope, cached in the version folder beside the Mercator ones); raster art at `?projection=flat`, composed on first ask from the version's Mercator tiles (each row reads the Mercator row at its latitude) and kept in its `flat/` folder. Raster art past ±85.05° stays blank, because the Mercator pyramid ends there; a flat pyramid built from the source image would fill it. The realm base image is pinned at ±90° when flat.
- World Studio's relief and diagnostics carry their equirectangular image beside the Mercator one (`flat` on the worker's relief and diagnostic payloads); the draft shows it pinned at the poles when flat. deck.gl's transport overlay steps aside in flat mode; the MapLibre route lines stay.
- Still Mercator: the map editor (every edit writes geometry, so converting it is its own job) and `/maps` dynamic mode once zoomed in.

## Realm Map Import Engine

A realm's political map from a file: a flat-colour **PNG/JPEG/WebP**, an **SVG** with a shape or group per nation, or
a **GeoJSON** FeatureCollection. Code: `src/lib/maps/import/` (engines, georeferencing, colour keys, name checks),
`src/server/modules/maps/map-import.*` (jobs, storage, plan and apply, rollback, upload, wiki), router
`geoEditor.mapImport` (`geo/editor/map-import.ts`), upload route `/api/admin/map-import/upload`, wizard
`src/app/admin/maps/_components/map-import/`. A generated world uses the same jobs, upload and rollback as kind `world`
(see [World generation](#world-generation-the-world-tab-atlas-release-a)); the wizard refuses a world bundle.

**Who:** `canImportRealmMap` (site admins, the founder, officers with the Map power; Ixnay admin-only; archived
realms refused) for uploads, analyses, dry runs, applies and rollbacks.

### Flow and jobs

1. **Upload** (multipart, 40 MB, Content-Length checked first): the kind is read from the bytes; the file is stored by
   its SHA-256 in `MAP_IMPORT_DIR` (default `.map-imports/` under the app, not public). Never base64 through tRPC.
2. **Analyse** (`mapImport.start`, or `startMapImport({ realmId, source: { kind, bytes | uploadId, filename },
   options, requestedBy })` from server code): a `MapImportJob` (status queued, running, succeeded, failed, cancelled;
   progress 0 to 100 and a stage text) runs the engine and stores its result in `MAP_IMPORT_DIR/results/<job>.json`
   and a summary (regions, report, georeference extent, suggested mapping) on the job.
3. **Map regions to nations** in the wizard; **dry run** (`mapImport.preview`): new, changed, unchanged and (replace
   mode) retired borders, unmatched regions, names that are not nations of the realm (with suggestions), and each
   nation's area (PostGIS geography × (radiusKm / 6371)², or the flat helpers at the realm's radius).
4. **Apply** (`mapImport.applyImport`): an apply job writes through the realm map writer (validated geometry, batched
   transactions, display names, country links, `geom_postgis`, areas on the realm's planet), retires the rest of the
   political layer in replace mode only, fills a nation's land area from its border **only when it has none** (option,
   on by default; re-checked at write time), rebuilds adjacency, drops the map caches and keeps a `MapImport`
   snapshot. Several regions may name one nation: they are merged into one border.
5. **Roll back** (`mapImport.rollback`): the realm's latest import still in place is restored from its snapshot
   (touched features as they were, created features deleted, linked countries' outline and land area restored). The
   snapshot is gzipped and capped at 64 MB of JSON; over the cap the import is applied without one and says so.

**Who runs jobs:** the `map-import` cron job (every minute, `runQueuedMapImports`) when it is in
`CRON_ENABLED_JOBS`: it runs analyses, with PNG tracing in a Bun worker thread, plus apply jobs left queued for two
minutes. Otherwise the web process runs the queue itself right after queueing, in-process, yielding to the event loop
every 40 ms (a Node worker thread cannot load the TypeScript source there). Apply jobs always start in the web process,
so its in-memory layer cache is dropped at once. A realm runs one job at a time (lease `map-import:<realmId>`); a
job queued behind it is retried every few seconds; a running job silent for 10 minutes is marked failed; Cancel stops
a running job at its next progress report. Both processes must see the same `MAP_IMPORT_DIR`.

### PNG engine (`src/lib/maps/import/png/`)

Decode once (sharp, 64-megapixel limit from the header) → **palette**: the colour key's colours, or the image's
dominant colours from a 15-bit histogram clustered by CIEDE2000 (a third of the tolerance merges; anti-aliasing and
JPEG halos join their colour) → every pixel snapped to the nearest palette colour within the tolerance (default ΔE 12)
through a 24-bit lookup table → detected colours that exist only as thin lines are dropped → a 3×3 majority vote
removes one-pixel lines → **border lines** (dark, nearly grey pixels, or listed line colours) and unmatched pixels are
grown over from their neighbours, so neighbours touch → regions under the minimum (default 0.002% of the image) merge
into their largest neighbour (on row runs) → every boundary is traced once along pixel edges, keeping only vertices
that matter (corners and junctions), so both sides of a border list the same points → rings become polygons with
holes by containment (`ring-assembly.ts`) → TopoJSON (shared arcs) → topological simplification (Visvalingam, 1.5 px²).
Nations made of several colours are merged along their shared arcs (`topojson-client` merge). The report lists each
colour's pixels and pieces, merged specks and unmatched colours. Sea colours are offered as ignored.

**Performance** (synthetic 8000 × 4000 map, about 130 nations with 3 px black borders and anti-aliased edges, Bun):
about 2 s for the PNG and 4.5 s for a JPEG of it (all distinct JPEG colours classified), plus about 0.1 s to build the
nations' borders; the old per-colour potrace path (since removed, with the `potrace` dependency) took about 1.1 s per
colour (about 2.5 minutes for 130 nations) in one tRPC call.

### SVG and GeoJSON engines

- **SVG** (`svg-engine.ts`, on the province importer's building blocks): `<path>` (arcs drawn as arcs),
  `<polygon>`, `<polyline>`, `<rect>`, `<circle>`, `<ellipse>`, accumulated `transform`s, `fill-rule`, holes by
  containment. A region is the nearest named `<g>` (`<title>`, Inkscape label, data-name, aria-label or a non-generic
  id), else the shape's own name, else its fill colour; unnamed regions take the `<text>` drawn over them. A layer
  named political, countries, nations, states or borders is read when present; sea and background shapes (named so,
  or covering most of the drawing) are left out. Coordinates are viewBox units, georeferenced like pixels.
- **GeoJSON** (`geojson-engine.ts`): a FeatureCollection whose `crs` names WGS84 (or none); a projected CRS is refused
  unless every coordinate is a valid lon/lat anyway. Non-negative coordinates beyond lon/lat range are read as image
  pixels and georeferenced. The wizard chooses the property holding the nation's name (suggested from `name`,
  `NAME`, `admin`, `sovereignt`…); features with one value are unioned into one region.

### Georeferencing (`georef.ts`)

Precedence: **control points** (three or more, fitted with the SVG calibration helper's Theil-Sen then least-squares
fit, with an RMSE warning over 1°), then **bounds** (a crop), then **whole globe** (warns when the image is not 2:1,
or 1:1 for Mercator). In **Mercator** the vertical axis is linear in Mercator y and the latitude comes from the inverse
Mercator (control points are fitted in Mercator space). The wizard previews the resulting extent
(`mapImport.previewGeoreference`), offers the wiki's capital coordinates as control points, and can save the
georeference as the realm's.

### Colour keys and names

A colour key (CSV: a colour and a name per row in either order, or a name with several colours; JSON:
`{ "#hex": "Nation" }`, `{ "Nation": ["#hex", …] }` or a list of objects) fills the mapping by nearest colour
(`colour-key.ts`). Names are checked against the realm's countries and roster pages with the world editor's matcher
(`nation-name-matching.ts`); unknown names are allowed (a nation claimed later by that name takes the border) and
flagged with close spellings.

### Import this map (from the realm's wiki)

The wiki panel's chosen map (`Realm.settings.map.source`) has **Import this map**: `mapImport.startFromWiki` fetches
the original (`fetchChosenWikiMapOriginal`, refused with CONFLICT when the wiki's file changed since it was chosen),
queues its analysis with the realm's credit line (stored on every imported border) and georeference, and opens the
wizard on it. The wizard shows each nation's locator map from `realms.wiki.infoboxHints` beside its choice.

### Layer writer (`map-import.pipeline.ts`)

`writePipelineLayers` is the writer under the world import and the realm map pipeline: validated geometry (lines and
points accepted on non-political layers), batched transactions, display names from `properties.name`, a `MapImport`
snapshot, and replace mode retires only the stale features of the layer types it imports. The layered Inkscape SVG
pipeline, the `importPipelineResult` procedure and Quick Update (Ixnay's single-layer SVG commits) were removed with
the Atlas overhaul; the wizard imports an SVG of nations for any realm.

## Viewer Performance

The public viewer (`/maps`, `MapContainer` → `IxWorldMap`, hooks in `src/components/maps/core/hooks/`) keeps pan, zoom and hover free of React renders and redundant worker work. Rules for anyone changing it:

- **No React state per frame.** Hover hit-testing (`useWorldMapInteractions`) is coalesced to one `queryRenderedFeatures` pass per animation frame and never stores the hovered country in state (hover only warms the country-panel query cache). `onZoomChange` fires on `zoomend`, and `MapContainer` keeps the new zoom only when its LOD bucket changes. `IxWorldMap` is memoised and receives only stable callbacks.
- **`setData` only on change.** Zoom-filtered point sources (cities, POIs, story pins, custom map labels) are re-filtered on `zoom` but pushed to the worker only when the filtered feature list differs (`setFilteredSourceData` in `utils/map-core-helpers.ts`). Subdivisions are pushed once per data change. The country-label distance fade (`utils/label-fade.ts`) runs on `moveend` and skips `setData` when no fade changed, which is always the case at globe zoom.
- **Hidden means `visibility: none`.** Base layers that are toggled off (climate, biomes, ice caps, rivers, …) are hidden with layout visibility, not opacity 0, so MapLibre neither tiles nor draws them. The political fill is the exception: it stays at opacity 0 so hover and click still work. Country labels live on one source (`source-country-labels`); there is no generic `source-country_labels`.
- **Level of detail.** `useMapDataBatched` downloads the first-paint layers (`CRITICAL_LAYERS`) from the layer route at the mid-zoom bucket and asks for the detail bucket only at zoom ≥ 7. It never refetches a coarser globe bucket after the first zoom. POIs and capitals come from `getMapBundleMarkers`; cities and subdivisions from `getMapBundleDetail`, once the viewer passes zoom 3 or opens the country card's State page; one of the two that can't be read is named in `failedLoads`, that answer isn't cached, and the State page offers another try (both are asked at the realm's map version, and keep the previous version's data on screen while the new one loads). Extra layers (e.g. climate) load one layer-route request each, and once loaded stay loaded, so toggling them is instant. When the map version moves, the realm's older versions' layers and overlay data are dropped from React Query (the bytes stay in the HTTP cache), so a long editing session does not pile up old maps.
- **Overlays and style readiness.** Overlay components check `isMapStyleReady()` (`src/lib/maps/geojson-layer-helpers.ts`), not `map.isStyleLoaded()`, which is false whenever any source is re-tiling and made overlays silently skip setup or cleanup mid-pan. `TransportOverlay`'s `styledata` handler is a no-op once its layers exist; it used to call `moveLayer` on every style event, which re-triggered itself and kept the map rendering every frame.
- **Cache invalidation.** `useMapLiveSync` coalesces bursts of `map_data_changed` SSE events into one invalidation (750 ms trailing).
- **Panel data loads on demand.** Hovering a nation for 200 ms warms its panel queries (`prefetchCountry` in `useMapState`); a click loads whatever is missing. Nothing is fetched for every nation up front.
- **Relief.** The colour relief, hillshade and 3D terrain share the DEM's land-only tiles (`land=1`), so each tile downloads once. The colour relief is clear up to 10 m, where the elevation bands below it show the same colour, so no fringe is drawn into the sea.
- **Phones.** On a touch screen the canvas is drawn at no more than 2 device pixels per CSS pixel (`mapPixelRatio`, `src/lib/maps/pixel-ratio.ts`) and the relief takes tiles one zoom level coarser: panning cost is pixels, not JavaScript.
- **No editor geometry in the viewer.** The viewer shares small helpers with the editor (`shared/overlay-primitives`, `shared/map-interaction`); they must not import the editor's polygon libraries. `client-server-entrypoints.test.ts` walks the imports.
- **Country embeds** (`CountryMapEmbed`) build one map when they come within 200 px of the viewport and put the neighbours into it when that layer arrives. The country card asks for wiki sections and pictures only on its Article page. In a wiki article's infobox on a touch screen the map is a still (`CountryMapStill`: the outline and capital as SVG from the same geo bundle) until it is tapped, so reading loads no MapLibre and no world layer; country pages stay live.
- **The address follows the selection** (`useMapAddress`). Picking a nation sets `?country=` as a new history entry, closing it clears the param in place, and Back returns to the nation before. A `country` link without `realm` gets the realm of its nation when the viewer's map would open on another one.

## Map Delivery (Atlas Release 0)

Layers and tiles reach the browser through versioned routes, not tRPC, so the browser's HTTP cache and the server's byte
caches do the work. Design: Atlas Release 0 spec.

- **Map version.** `Realm.mapVersion` (Ixnay is realm `default`) is moved by `invalidateRealmMap(db, realmId)`
  (`src/server/shared/map-invalidation.ts`) to `GREATEST(version + 1, epoch seconds)`: up by one, but never below the
  clock, so a database restored to an older state jumps past every version its immutable URLs and tile folders carried
  (a version is ten digits from the first edit on; `parseMapVersion` accepts up to a 32-bit integer). Every write path that changes what a realm's layers hold calls after
  its transaction commits (border saves, split and merge, imports and rollbacks, linkage, sovereignty, area
  recomputes). It also clears that realm's assembled layers, runs the hooks of the other caches (packed layers, the tile
  access memo) and drops the cached map tRPC reads (`MAP_TRPC_KEYS`). `invalidateAllRealmMaps(db)` is for global admin
  work with no realm. `getRealmMapVersion` memoises the version for 5 s per process, so a bump made by the cron worker
  shows up in the web process within 5 s.
- **Layer route** `GET /api/map-layers/<realm>/<version>/<layer>?bucket=<0|1|2>&format=<n>`. `<realm>` is an id or a
  slug (Ixnay answers to `ixnay`, `ixworld` and `default`); `bucket` is the zoom level of detail (0 globe, 1 mid and the
  default, 2 detail); `format` is `LAYER_FORMAT_VERSION` (`src/lib/maps/layer-format.ts`), which changes when the packed
  wire format or the loader does. The body is the packed layer (`geojson-pack.ts`) as a ready string from one
  `ByteBoundedCache` (256 MB, 24 h TTL, `layer-delivery.ts`) keyed by realm, version, format, layer and bucket; a miss
  builds the layer once however many requests wait for it. A URL naming the current version and format is served
  `public, max-age=31536000, immutable` for Ixnay and published realms when it names the realm by id (the client
  always does) and `public, max-age=300` when it names a slug, which can be renamed, with an `ETag` that
  `If-None-Match` turns into a 304; a URL naming an older version or format gets the current data with `public, no-cache`. An unpublished (draft or
  generating) realm's layers go only to those who may see it, as `private, no-store`; a realm the viewer may not see is
  a 404 (`private, no-store`), and an unknown `bucket` a 400. A realm with no such layer gets an empty FeatureCollection,
  not an error.
- **Coverage simplification** (`modules/maps/coverage-simplify.ts`). The political layer is simplified per bucket (0.025,
  0.008 and 0.002 degrees) with PostGIS `ST_CoverageSimplify` over the realm's active features, so a border two nations
  share keeps the same vertices on both sides. A row whose bounding box is wider than 180 degrees (it crosses +-180, so
  its `geom_postgis` is a planar sliver) and a row the simplification empties are left out of the coverage and
  simplified one polygon at a time from their GeoJSON with turf; if the function is missing, or GEOS refuses the
  coverage, the whole layer takes that path. The decorative polygon layers are not coverage-simplified.
- **Vector tiles** `GET /api/map-tiles/<realm>/<version>/f<format>/<layer>/<z>/<x>/<y>` for `altitudes`, `rivers` and `lakes`
  (z0 to z6), rendered by PostGIS (`modules/maps/tile-render.ts`). `<format>` is `TILE_FORMAT_VERSION` (`src/lib/maps/tile-format.ts`),
  which any change to what the renderer produces must bump: tiles are `immutable` for a year in browsers and kept on
  disk, so a new format is a new URL and a new folder (a URL of another format gets this build's tile as
  `private, no-store`). A rendered tile is written to the tile folder (`MAP_TILE_DIR`,
  above) and read back from it through a 32 MB in-memory cache (1 h TTL), so a cached tile costs no query. A request
  for an older version gets the current version's tile as `private, no-store` (it is not that URL's content); a version
  above the realm's is a 404. Ixnay's and published realms' tiles are `immutable` when the URL names the realm by id and
  `public, max-age=300` when it names a slug (a slug can be renamed); unpublished realms are `private, no-store`. The
  realm row (status, owner) behind that decision is memoised for 60 s, the answer for the viewer never is.
- **Cron jobs** (`src/server/cron/jobs.ts`, both every 5 minutes, both to be named in `CRON_ENABLED_JOBS`):
  - `map-tiles` renders z0 to z3 of the three layers for Ixnay and every published realm whose current version has no
    `.done` marker, then removes the folders of versions a newer one has outlived for more than a day. A run stops
    starting tiles after 15 minutes and the next one continues. Deeper zooms render on first request. It needs the
    same `MAP_TILE_DIR` as the web app. Without the job the web process still cleans up
    after itself: after it renders a tile it removes the realm's outlived version folders (at most once an hour per
    realm, never the current version), so the disk cannot fill; pre-rendering is what the job adds.
  - `geo-profiles` recomputes, one country at a time (20 minute run budget), the geo profiles that
    `geoCore.recalculateGeoProfiles` marked stale, and any country without one. The mutation only queues; the toast
    says when the job last ran.
- **Geo profile.** `geoCore.getCountryGeoProfile` is a `cachedStaticProcedure` (1 h). Its queries read the indexed
  `geom_postgis` columns of `"Country"` and `map_layers` (bounding-box `&&` first, `ST_Subdivide` pieces of the country for
  the river and lake clips), filter by the country's realm and run together in one `Promise.all`.

### Release 0 acceptance (`bun run perf:atlas`)

`scripts/perf/atlas-bench.ts` ([scripts README](../../scripts/README.md)) runs the targets against
the local database in process and exits 1 if any fails. The figures below are from one run on 2026-10-12 against the
`ixstats_wv1` clone (Ixnay only: 183 political features, 93,631 points; WSL2, 8 GB). Timings move from run to run; the
geo profile has the least headroom against its limit.

| Target | Limit | Measured (one run) |
| :--- | :---: | :--- |
| Layer route, event-loop block on a hit (political, buckets 0 to 2, 60 hits) | 50 ms | 8.53 ms max, 0.02 ms median (cold builds 345 / 288 / 269 ms) |
| Layer route, repeat request with `If-None-Match` | 304 | 304 in 0.19 ms; the versioned URL, asked by realm id, `immutable` |
| Tile route, DB statements on a warm disk hit (z1 and z2, three layers, 60 tiles, fresh process) | 0 | 0 (cold render 3,455 ms, 120 statements) |
| Tile route, event-loop block on a warm hit | 50 ms | 1.69 ms max on disk, 0.15 ms max in memory |
| `getCountryGeoProfile`, Caphiria, tRPC cache bypassed, median of 5 | 400 ms | 294 ms (first call 405 ms) |
| Border drag, JS per frame on Caphiria (7,279 points, shared vertex), p95 of the 55 frames after 5 warm-up frames | 4 ms | 2.0 ms (mean 1.57 ms) |
| Region reshape, overlap checks during a 10-move drag / overlap time in the mouse-up frame / checks after mouse-up, when idle | 0 / 16 ms / 1 | 0 / 0 ms / 1 |
| Autosave payload after 50 drags | 1 MB | 154 KB |
| Coverage simplify, political features left unsimplified | 0 | 0: 93,631 points raw to 53,742 / 61,870 / 75,348 (buckets 0 / 1 / 2); 178 features by `ST_CoverageSimplify`, the 5 crossing +-180 by the per-polygon fallback |

All 14 gated lines passed in that run, and the script printed two `INFO` lines, which have no limit. The slowest drag
frame was 4.48 ms, the very first of the 60 (the drag path compiling: it is among the warm-up frames the gate skips),
and the one overlap check of a region reshape, 66 ms on a 722-point region, ran after the mouse-up frame had been
handled, when the browser is idle, so it delays no frame (the hook's `requestIdleCallback` is a 50 ms timer in the
benchmark's jsdom). The benchmark cannot see a browser: a second `/maps` load is checked as the immutable URL and the
304 the layer route sends, not as a download that does not happen, and the release frame is the overlap work in the
mouse-up handler over a fake map, not a painted frame. It writes nothing to the database (it counts write statements
and fails on one) and renders tiles into a temporary folder it removes, never `MAP_TILE_DIR`.

### Release A and Studio acceptance (world generator, `bun run perf:atlas`)

The same script measures the world generator in two fresh child processes (`scripts/perf/atlas-bench-worldgen.ts`): the Eurth preset at the default size (66,626 cells), seed 7, under Bun. One run on 2026-12-25, with the monthly climate (the limits for first generation, reroll and the climate restart were raised for it):

| Target | Limit | Measured (one run) |
| :--- | :---: | :--- |
| `generateWorld`, first generation in a cold process | 1300 ms | 820 ms |
| `generateWorld`, reroll to a new seed (new mesh), median of 5 | 1200 ms | 640 ms (616 to 694) |
| Restart at mesh (change of seed on the stage cache), median of 5 | 1000 ms | 646 ms (606 to 664) |
| Restart at land (`oceanPercentage`), median of 5 | 600 ms | 273 ms (257 to 283) |
| Restart at climate (`temperatureOffset`), median of 5 | 400 ms | 167 ms (152 to 171) |
| Restart at nations (`countryCountRange`), median of 5 | 250 ms | 55 ms (54 to 59) |
| Restart at output (`hasIcecaps`), median of 5 | 200 ms | 37 ms (36 to 43) |

The output limit is 200 ms, not the spec's 150: the export alone measures 100 to 150 ms on a cold process. The per-stage lines replaced the old "slider change" line. The `INFO` figures below are from the 2026-10-12 run. Printed as `INFO` lines, with no limit: the worker's runner (`createWorldRunner`, called directly) end to end per message. First message 1,153 ms (`generateWorld` 948, layer stringify 17, relief preview 61, stats 0.6, buffer copies 1.5, and the remainder the cold start of the code after the generator); slider message 199 ms (median over one change reaching each stage after the mesh) and reroll message 694 ms (median of 5), of which the runner's own work after `generateWorld` is about 75 ms. Not seen: the structured clone of the posted result, the main thread's blob URLs and draft sources, and the browser's engine (the worker runs on V8, Bun on JavaScriptCore; in Node 20 the first generation took about 0.97 s). Running only these lines: the benchmark needs the database for the rest, so the whole of `bun run perf:atlas` runs. Timings move with the box's load: the cold first generation has the least headroom against its limit.

## Country Card

Picking a nation on `/maps` opens a floating card at the top right; on phones it is a bottom sheet.

- **State.** One pure reducer, `cardReducer` (`src/lib/maps/country-card-state.ts`): the nation, the page, the relations group and the steps back. `useMapState` holds it and moves the camera. The browser's address records the nation, not the page.
- **Frame.** `MapCardFrame` serves the country, city or place, route and pin panels: a Lens card on desktop, `SnapBottomSheet` on phones. Its width, inset and phone peek height, and the camera offsets that keep a nation clear of it, are in `src/lib/maps/map-card-layout.ts`.
- **Pages.** `src/components/maps/core/country-card/`: `CountryCard` switches between `CardFront` and the pages registered in `pages.ts` (Article, Economy, State, Relations, Land). The front page reuses `PosterHeader` and `VitalityStrip` from the country actions sheet. Territory with no nation record gets `ShortCard`. A page loads its data when it opens.
- **State on the map.** While the State page is open, `withTerritory` (`src/lib/maps/territory-overlays.ts`) shows that nation's provinces and cities over the viewer's own layer choice, which returns when the page closes. If the viewer turns either layer off, their choice wins.
- **Relations on the map.** `useRelationRows` is the one source for the page's list and the map. `src/lib/maps/relation-groups.ts` holds the rows and colours (public alliances only), `useRelationHighlights` draws the layers `relation-fill` and `relation-outline` and removes them when the page closes, and `useRelationFit` fits each nation and group in view once.
- **Land borders.** `loadLandBorders` (`src/server/modules/maps/land-borders.ts`) is the only border query of the card: `geoCore.getNeighbors` and `geoCore.getCountryGeoProfile` both use it. It compares unwrapped outlines within 0.01° and includes territory with no nation record. Coastline is the perimeter less those borders, and an island is a nation with a coast and no land neighbours.

## Map Layers & Stacking Order

MapLibre GL JS renders vector GeoJSON layers. Hydrological layers strictly render **above** political boundaries for correct cartographic presentation:

| Layer | Source File | z-Index | Purpose | Compression Tolerance |
| :--- | :--- | :---: | :--- | :---: |
| `rivers` | `rivers.geojson` | **7** | River linestrings with flow hierarchy | 0.035 |
| `lakes` | `lakes.geojson` | **6** | Freshwater and saline lakes | 0.02 |
| `political` | `political.geojson` | **4** | National borders & sovereign territory fills | 0.008 |
| `climate` | `climate.geojson` | **2** | 12 Trewartha biome zone polygons | 0.05 |
| `altitudes` | `altitudes.geojson` | **1** | 9-zone hypsometric elevation contours | 0.05 |

z-index values are `LAYER_CONFIGS` in `src/lib/maps/map-config.ts`; tolerances are the base `LAYER_COMPRESSION` values in `src/server/modules/maps/layer-lod.ts` (mid-zoom defaults; `LOD_OVERRIDES` change them for globe and detail zoom).

---

## Map Editor Studio Architecture (`/admin/maps/editor`, `/mycountry/map-editor`, in-place on `/maps`)

The Map Editor (`MapEditorOverlay`, `src/components/maps/editor/`) is a full-screen vector cartography workstation for authoring geography at national, regional, and municipal levels:

### 1. Authoring Toolset & Entity Types
- **Sovereign Boundaries & Territories**: Draw, split, merge, and modify national border polygons with shared-vertex topology locking to prevent border overlap slivers or tears.
- **Sub-National Regions & Provinces**: Partition sovereign territory into administrative subdivisions, states, and cantons with autonomous attribute rollups.
- **Cities & Municipalities**: Place capital cities, industrial hubs, and ports with population weight and review status.
- **Points of Interest (POIs) & Landmarks**: Place historical sites, military fortifications, mountain peaks, canal locks, and natural superlatives.
- **Story Pins & Storylines** (AT-14): the country editor's **Stories** tab (`panels/StorylinesPanel.tsx`) creates, recolours and deletes storylines, adds the country's story pins to one (appended after its last pin), takes them out again, and writes a new event (title, IxTime year, category, text) straight into a storyline at one of the country's cities, POIs, story pins or peaks. It previews the same `StorylineTimeline` the map's story pin modal shows once a storyline has two or more pins. Storyline writes are `geoFeatures.createStoryline` / `updateStoryline` / `deleteStoryline` / `addPinToStoryline` / `removePinFromStoryline` (`geo/features/storylines.ts`; owner of the country or privileged, `assertOwnCountry` plus `findFirst({ id, countryId })`; deleting a storyline keeps its pins). `createStoryPin` / `updateStoryPin` refuse a `storylineId` from another country. These writes bypass the editor's undo history.
- **Transit & Trade Corridors**: Friction-weighted pathfinding generating realistic highway, rail, and maritime shipping routes following terrain contours.

### 2. Precision GIS & Vertex Snapping Model
- **Polygon Snapping**: Snaps vertices to neighboring borders, coastlines and rivers (per-layer snap toggles, `src/lib/maps/editor-prefs.ts`), with shared-edge cascading (`src/lib/maps/topology-engine.ts`) maintaining topological correctness.
- **Copy-on-Write Polygon Updates (`border-editor.ts`)**: `cloneRingsWithTarget` avoids full geometry deep-clones during 60fps drag operations.
- **Two-Phase Hit-Testing (`src/components/maps/editor/utils/hit-test.ts`)**: Exact point selection wins, polygon containment second, grab-assist over empty space only.
- **Nominal Coordinate Typing (`src/types/maps/editor-domain.ts`)**: TypeScript nominal types (`Lng`, `Lat`, `GeoPoint`, `ScreenPoint`) prevent axis-inversion coordinate bugs.
- **Import / export**: Province SVG/PNG import in the editor (`province-importer/`); a realm's whole political map from PNG/JPEG, SVG or GeoJSON through the [realm map import](#realm-map-import-engine), through Atlas → **Import a map** or the realm's Manage tab. The editor's Settings menu imports a GeoJSON file (points → cities, or POIs when the feature has a `category`; polygons → regions; lines are skipped) and exports every feature as a GeoJSON FeatureCollection (`src/hooks/map-editor/editor-geo-ops.ts`). An import is one undo step. There is no SVG export.

### 3. Editing Model: Undo, Drafts, Confirmations
- **Every write is undoable.** Creates, deletes, attribute edits, point drags, region reshapes with their topology-cascaded neighbours, border edits, coastline edits, area transforms, local terrain generation, and bulk edits are logged server-side to `MapChangeLog` (`withMapChange`, `src/server/modules/maps/map-change-log.ts`) and driven in the UI by `useMapUndo` (`geoEditor.history` / `revertChange` / `redoChange`). Multi-feature operations record a single atomic change entry. Undo/redo run one at a time and close any open vertex/path edit first.
- **Region reshaping** (select a region → drag vertices, click a midpoint to add, right-click/Backspace to remove) saves through `geoFeatures.updateSubdivision` with `cascadedNeighbors`, writing only the neighbours whose shared vertices actually moved. "Done" saves only when something changed; "Discard" restores the neighbours. While a save is on its way its button reads "Saving", and Save, "Simplify and save" and Discard wait for the answer; Done pressed meanwhile leaves once it is saved, and leaving the nation or picking another tool never waits.
- **Tools that were stubs now work:** route and river drawing collect clicks (Enter finishes a route), the split-region tool draws a line and splits into "A"/"B" pieces, scatter cities, regional capitals for regions with no city ("Auto-Create Cities" while gaps are highlighted, `H`), snap city to region border / coastline (the `background` landmass layer, within 3°), bulk edit of region type/level/colour/government type (colour and government type go through `countryGeo.upsertSubdivision`), and the gap / empty-region overlay. Union keeps the merged shape and deletes the others; subtract and intersect reshape the first region and keep the rest.
- **Drafts:** an unsaved placement or drawing (placed point, closed shape, route waypoints, river path) is mirrored to `localStorage` per country and offered back when the editor reopens (`useEditorDraft`). Saved edits need no draft — they are on the server already.
- **Leaving:** the status bar shows Saving… / Unsaved / Saved *n* ago and the last error; the exit button asks before discarding unsaved work, and the browser warns on reload/close while work is unsaved.
- **Confirmations** use a themed AlertDialog (`EditorConfirmDialog`) instead of `window.confirm`; deleting from the Delete key, context menu, inspector, tool bar or header always asks and says the delete can be undone.
- **Keyboard:** one listener in `useMapEditorOverlayState` owns undo/redo, selection (Ctrl+A / Ctrl+D / Ctrl+J duplicate), Delete, Enter, Escape (close menu → cancel drawing → clear selection → leave tool → exit), `G` grid, `H` gaps, `F` panels, `I` import, `?` shortcut sheet, and the border editor's `V P X M T B`; tool letters (`V M C P K T Y R J U`) go through the plugin provider. The shortcut sheet lists exactly what is wired.
- **Wiki tab** (country editor): scans unlinked features against IxWiki search, links the best match in one click and lists map-vs-infobox conflicts (`WikiScannerPanel`, `useWikiScanner`).

### 4. Performance Model
- **Pointer work never re-renders the editor.** Cursor position, hovered feature, terrain-at-cursor and zoom live in `transientMapStore`, which notifies at most once per animation frame; only leaf components (status bar, hover tooltip, elevation HUD) subscribe. Hover hit-testing (`queryRenderedFeatures`), the lasso/marquee outline and cascade previews during a vertex drag are all frame-batched and drawn straight into their GeoJSON sources.
- **Layers upload only on real change.** `useMapLayers` keys feature uploads on the features array and the visibility *values*; opacity is a paint-property effect. The overlay passes memoised layer props, and the plugin context is stable (plugins read `context.state` through a getter), so map listeners are not re-registered on unrelated renders.
- **Border vertex drag** (`useBorderDrag.ts`, `src/lib/maps/border-drag.ts`). The shapes live in a ref while a vertex moves: a frame copies only the touched rings (the vertex and the neighbour vertices on it, through `cascadeMoveVertex`), draws a small `border-drag` source (the vertex and its two edges) and the outline's `active-feature` data, and sends the live area through `transientMapStore`. React state is set once, at mouse-up (`commitDrag`), as one undo entry.
- **Border autosave** (`useBorderAutosave.ts`, `src/lib/maps/border-draft.ts`). After 30 s without a change while dirty, the editor session stores `{ featureId, geometry, dirtyNeighbors, savedAt }` and no undo stack (154 KB after 50 drags on Caphiria, against 15.1 MB before). `startBorderEditSession` returns the draft only for the same user and feature, saved after the feature's last update and less than 24 h ago, minus any moved neighbour that was saved since; the editor offers Restore or Discard (`restoreDraft`, `discardDraft`).
- **Region reshape** runs no overlap check while a vertex is dragged. Mouse-up runs it once, against the regions that share a vertex with the edited one (`useSubdivisionVertexEdit`).
- **Rulers** re-render on map move in their own component (`EditorRulers`), so they track the camera without re-rendering the map.
- **Feature queries** are invalidated through one debounced call per burst (features + routes only; the country border and linkage are not refetched after feature edits).
- **Phones** mount the bottom-sheet drawer in `EditorShell` for outline/inspector controls; desktop mounts the docked Outline and Inspector panels around the live canvas.

---

## Pluggable Overlay Framework (`OVERLAY_REGISTRY`)

The overlay architecture (`src/lib/maps/overlay-registry.ts`) enables declarative, pluggable map overlays powered by `geojson-layer-helpers.ts`:
1. **Fill Overlays** (Mutually Exclusive): Recolor political boundaries — wealth, population, economic tier, vitality, health, trade balance, canon density (`ChoroplethOverlay`) and crises (`RiskHeatmapOverlay`).
2. **Feature Overlays** (Combinable): Cities, POIs, subdivisions, story pins and map labels (visibility toggles rendered by `IxWorldMap`).
3. **Analytics Overlays** (Combinable): Diplomacy (`GeopoliticalOverlay` showing alliances, embassies, conflict hotspots) and transport networks (`TransportOverlay`).

---

## MyCountry Tier-0 Single Source of Truth

Geography serves as the foundational data source across the platform:
- **Spatial Boundaries**: `MapLayer` plus the cached geometry columns on `Country` (`src/lib/country-geo/sync.ts`) and `BorderHistory` are authoritative for geometry, area, centroid and bounding box. The unused `Territory` model was dropped with D9 (2026-10-27). Adjacency is computed live with PostGIS `ST_Touches`.
- **Settlements**: `City`, `Subdivision`, `PointOfInterest`, `StoryPin`, `Storyline`, `MapLabel` foreign-key linked to `Country.id` (a realm label has no country and names its realm instead).
- **Admin lock**: `editableByOwner: false` on a subdivision, city, peak, named river or lake stops its country's owner from changing or deleting it (`geoFeatures` update/delete, `countryGeo` upserts of an existing row, topology cascades; an owner's batch simplify skips it). Admins can always edit (`server/shared/map-feature-lock.ts`). No UI sets the flag yet.
- **Attribute Rollups**: `hybrid` (default), `top-down`, and `bottom-up` rollup modes aggregate population and GDP only. Bottom-up overwrites the national figures, and with no approved subdivisions it falls back to the sum of city populations.

---

## Geo API Routers (`src/server/api/routers/`)

- `geo/core/` (`geoCore`) – World map geometry and bundles, country geometry/neighbors, point lookups, geo profiles, overlays, border history, and area/profile recalculation
- `geo/features/` (`geoFeatures`) – Cities, POIs, subdivisions, story pins and storylines (`getCountryStorylines`, storyline CRUD, add/remove pins), map labels, and named superlatives (`createPeak`, `createNamedRiver`, `createNamedLake`)
- `geo/editor/` (`geoEditor`) – Border editing mutations, split/merge, linkage, the spatial submission review queue, realm map import (`mapImport.*`), plus Batch 1–6 modules: server-backed `history` (`MapChangeLog` undo/redo), `drafts` (private draft realms & publish/preview tokens), `checkpoints` (named snapshots & restore), `building` (draw/delete/recolour nations, coastline edits, area transforms, local terrain synthesis), `output` (high-res map renders via `/api/map-render`), `sync` (granular map powers & player-request controls), and `collab` (presence, soft-locks, and realm-admin Map Notes via `/api/sse/map-collab`)
- `geo/admin/` (`geoAdmin`) – Province and city imports (the province and city imports are country-owner procedures, not admin-only)
- `geo/sovereignty.ts` (`geoSovereignty`), `geo/wiki.ts` (`geoWiki`) – Sovereignty relations; wiki intros/infobox lookups for features
- `countryGeo.ts` – Geo bundles and compliance, `sampleTerrainAt`, settlement upserts (`upsertCity`, `upsertSubdivision`), rollup mode, and wiki population
- `transport/` – Friction-based transit corridor generation, route CRUD, travel-time and national mobility queries
- `realms/` (`realms`) – Realm lookup, nation claims and the claims review queue (see [Realms](../architecture/realms-framework-spec.md)); `realms.map` serves a realm's map display and settings, recomputes its areas ([Realm maps](#realm-maps)) and runs the World tab's lock status, published presets and slot tools (`worldStatus`, `worldPresets`, `worldSlot`, `setSlotClaimable`, `deleteSlot`)
- `atlas/` (`atlas`) – The admin side of [Atlas and World Studio](#atlas-and-world-studio): `studio` (realm measures, `applyStatus`, `createRealm`), `presets`, `jobs`, `realms` (overview, page figures, cache refresh) and `health`; all `adminProcedure`

---

## Related Documentation

- [Oceanography Report](../research/oceanography-report.md)
- [Framework Specification (Realms)](../architecture/realms-framework-spec.md)
- [API Reference: Maps & Geography](../reference/api-complete.md#maps--geography)
