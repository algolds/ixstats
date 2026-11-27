# Terrain Phase 3: constrained synthesis for hand-drawn realms (design)

Approved by the owner 2026-11-15 (direction) and 2026-11-27 (review rulings). Source audit: the maps/terrain/worldgen
audit of 2026-11-15, Phase 3 and its 2026-11-27 review.

## Problem

Ixnay and Eurth are hand-drawn. The only elevation they store is 9 band polygons (`map_layers` `altitudes`). Today's
DEM (`src/server/modules/maps/realm-dem.ts`) rebuilds heights from the bands with a chamfer distance ramp plus a
tiled value-noise texture: creases along each band's medial axis, flat-topped mountains, no valleys, rivers that do
not sit in valleys.

## Goal

A synthesized 8192×4096 height grid per hand-drawn realm that:
- keeps every land pixel inside its band's floor and ceiling (≥ 99.5% of land pixels, conflicts excluded);
- drains: every land pixel reaches the sea, a lake, or a declared endorheic basin (no other pits);
- has dendritic valleys carved by stream-power erosion, with the drawn rivers sitting in valleys;
- becomes the realm's DEM, with the band-ramp DEM as the fallback whenever the bands change.

## Rulings (owner)

1. **Constraint priority: bands > coast > rivers.** Bands are never broken. Rivers bend to fit. A river drawn uphill
   across bands is a conflict: listed, not carved.
2. **Endorheic basins are allowed.** An enclosed lowland with no lake is not carved open through a higher band; it
   stays a basin and is listed.
3. **Conflict list.** The synthesis writes every conflict (river id and segment, basin bounding box) for a fix pass in
   the editor. Listed conflicts are excluded from the 99.5% band-match gate.
4. **Canon realms show approximate heights.** On a realm whose DEM comes from bands, the map readout shows heights
   rounded to 100 m as "about 2,300 m". The server rounds, so the API never exposes invented precision.
5. **No invented sea floor features.** The sea floor stays the shipped shelf/slope/abyss (`addSeaFloor`): no
   trenches, no ridges. Synthesis shapes land only.
6. **Runs offline on dev, uploaded.** Synthesis never runs on the production box. A dev script writes the grid file;
   a prod script stores it and rebuilds the DEM. A band edit in prod makes the stored grid stale, and the DEM falls
   back to the band ramp until the next upload.
7. **One solver.** The erosion code is pure and lives in `src/lib/worldgen/terrain/`, so worldgen v3 (Phase 4) reuses
   it for generated worlds. Debug it on clean synthetic input first.

## Technical design (from the 2026-11-27 review)

- **Base field:** the chamfer band ramp with its creases removed: a Poisson solve whose source is the ramp's own
  Laplacian blurred, band edges held at their limits, then clamped to the band.
- **Detail:** ridged and domain-warped fBm evaluated on the unit sphere (no tile repeat, no east-west squash),
  amplitude capped by each pixel's headroom to its band limits.
- **Spherical grid:** equirectangular 2:1. D8 distances in metres (`dx = cos(lat)·dy`), drainage area weighted by
  pixel area (`cos(lat)`), wrap at ±180°, the top and bottom rows joined across the pole.
- **Erosion:** implicit stream-power (Braun–Willett, n = 1, O(n) per iteration on the D8 graph), a thermal pass, and a
  pull toward each band's limits whose weight rises over the iterations, instead of a hard clamp each iteration
  (which would terrace every band floor). One hard clamp at the end, then priority-flood + ε so flats drain.
- **Coarse-to-fine:** most iterations at 2048×1024, upsample, a few at 8192×4096. Peak memory about 1 GB.
- **Quality metrics:** band match %, pits outside outlets and basins, river-in-valley share (river pixels lower than
  the ground either side).
- **Acceptance:** band match ≥ 99.5% of land pixels (conflicts excluded); 0 pits outside lakes and listed basins;
  river-in-valley ≥ 0.8 of unconflicted river pixels; a full 8192 run under 10 minutes on the dev machine.
