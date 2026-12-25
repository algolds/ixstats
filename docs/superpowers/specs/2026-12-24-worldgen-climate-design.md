# Worldgen climate, step 1: monthly temperature and rain

Status: approved by the owner on 2026-12-24. Built on `feat/worldgen-climate` (2026-12-25); not deployed. Where the code and this text differ, the code and
[maps.md](../../systems/maps.md#realm-climate) are right.

Items marked **[call]** were chosen by the designer, not the owner. "Trial" means a throwaway prototype run on
2026-12-24 against the real Earth and the stored Ixnay and Eurth maps; none of its code is in the repo.

## Intent

The generator works out one yearly temperature and one yearly rainfall per place, guesses the seasons, and throws the
numbers away once a world is applied. Hand-drawn realms have climate zones but no numbers at all, so the country card
shows a separate rough formula.

Step 1 gives every mapped realm, drawn or generated, twelve months of temperature and rain that agree with its climate
map. It is the base for the later steps: land and water (2), paint and lock (3), resources (4), and growth and costs (5).

## Owner's rulings

1. **The drawn map is law.** Drawn climate zones never change. The model finds monthly values that fit each zone, and
   lists the places where that was a stretch for an editor to look at.
2. **Monthly rules, kept fast.** Moving rain belts and winds, monsoons, sea temperatures, seasonal snow. The browser
   preview stays under about 2 s.
3. **Earth only.** The two existing sliders, warmth and rainfall. No tilt, spin or planet size.
4. **Upgrade the current generator in place** (approach A below).
5. Earlier rulings that still hold: canon realms show approximate values, and heavy work never runs on the production box.

## Goals

- "What's here" shows a place's temperature and rain through the year.
- Those numbers never contradict the climate zone shown beside them.
- Generated worlds get their zones from the twelve months, by the published rules, not from latitude shortcuts.
- The climate scores better on the real Earth than today, and the tests stop it from slipping back.
- One path for drawn and generated realms.

## Non-goals

- Any change to an existing nation's stats, population or GDP. That is step 5.
- Drawing or locking climate in the generator. That is step 3, which reuses the fitting function made here.
- Temperature and rain as map layers. The file made here can feed them later.
- Changes to snow on the Terrain base map. Seasonal snow is worked out here only as far as temperature and rain need it.

## Anti-goals

- A number that disagrees with the zone, or two numbers for the same thing.
- A better world score bought by ruining a region (the trial did exactly this, see Acceptance).
- False precision on a drawn map.
- A drawn zone edited, moved or recoloured by any of this code.

## Today

| Piece                                                                           | Where                                                                                                                     |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Climate stage: winds, upwind trace, temperature, currents, rain, rivers, biomes | `src/lib/worldgen/v2/hydro-climate.ts`                                                                                    |
| Stage cache and restart points                                                  | `src/lib/worldgen/v2/stages.ts`                                                                                           |
| Earth score test and its fixture                                                | `src/tests/lib/worldgen/v2/earth-climate.test.ts`, `src/tests/fixtures/earth-climate.bin.gz`                              |
| Realm heights, and reading one point                                            | `src/server/modules/maps/realm-dem.ts`                                                                                    |
| Pipeline steps, and the job queued after a terrain edit                         | `src/lib/maps/realm-map-pipeline.ts`, `queueTerrainRebuild` in `src/server/modules/maps/map-building-shared.ts`           |
| Relief built after a generated world is applied                                 | `src/server/modules/maps/world-import.ts`                                                                                 |
| Drawn zone to code                                                              | `climateZoneOf` (`src/lib/maps/climate-zones.ts`), `climateCodeOf` (`src/server/modules/maps/realm-terrain-base.ts`)      |
| "What's here"                                                                   | `getPointInfo` in `src/server/api/routers/geo/core/point-queries.ts`, `src/components/maps/core/MapPinInfoPanel.tsx`      |
| The rough formula                                                               | `estimateTemperature`, `estimatePrecipitation` in `src/lib/maps/geo-analytics.ts`, used only by `geo/core/geo-profile.ts` |

Ixnay's zones are Trewartha types known by fill colour. Eurth's are Köppen types known by its climate key.

## Approaches

- **A. Upgrade the current generator (picked by the owner).** Reuses the mesh, the stages, the worker and the tests.
  Its 90 km cells limit fine detail.
- **B. A new fine-grid engine.** More detail, but a rewrite of every stage, and too slow for a live preview.
- **C. A separate tool for drawn realms.** Quick for Ixnay, but generated worlds would keep the old climate, and there
  would be two models to maintain.

## Design

### 1. The monthly model

Replaces the yearly temperature and rain rules inside the climate stage. It stays pure code that runs in the browser
and on the server.

- **Temperature:** the yearly mean as today, plus a yearly swing that grows with latitude and distance from the sea.
  Coasts lag and swing less than interiors.
- **Moisture:** trace the air from eight compass directions once per world. Each month mixes those traces by the wind of
  that month. The trial took about 65 ms for all eight.
- **Rain:** a tropical belt that follows the sun, further over land than over sea; a dry subtropical belt that shifts with
  it; mid-latitude storm tracks, stronger in winter; and summer flow from sea to land (monsoons). Mountains and cold
  or warm currents act on it as today.
- **Humid east coasts:** between about 20° and 40°, the eastern side of a continent is wet and the western side dry.
  Today's rules and the trial's both miss this. It needs a rule of its own and is the hardest part of this step.
- **Yearly values** (`temp`, `prec`) are the mean and sum of the months, so rivers, lakes and nations keep reading the
  same fields.
- **No new stored arrays [call].** A cell's twelve months are worked out by one function when needed, not kept on the
  graph. The trial did all land cells in 15 to 22 ms.

### 2. The zone rules

One pure module holds the published rules for both systems, taking twelve temperatures, twelve rains and the hemisphere:

- **Trewartha**, 11 types. Highland (H) is decided by height, as today, and has no monthly rule.
- **Köppen**, with second and third letters. C and D split at −3 °C in the coldest month **[call]**.

Generated worlds classify with the Trewartha rules, which replaces the latitude shortcut for dry summers (Cs) and the
fixed 1,700 mm line between Ar and Aw. The current ice-sheet rule (Fi on a very cold yearly mean) stays.

### 3. Fitting to a drawn zone

Each zone code has a textbook year: a typical yearly mean, swing, rain total and wet season, which meets the zone's own
rules. To fit a place:

1. Blend temperature and rain, separately, toward the textbook year, and find the smallest blend that meets the zone's
   rules (none, if the model's months already meet them).
2. Take the temperature at that blend.
3. Blend the rain by its smallest blend or 60%, whichever is larger, for every place with a rule, those already meeting
   it included. If the rules fail there, go on in steps of 1/20 to the first blend that meets them. Where none up to the
   textbook year does (a cool steppe, whose dry line the textbook's rain is past), take the nearest step below that
   does, down to the smallest blend, which always does.

**Changed by the owner on 2026-12-24** for rain only. The smallest blend stops at the drawn zone's driest (or wettest)
edge, so humid nations read far too dry (Yonderre, mostly Cf: 481 mm). Going twice as far as the smallest blend was
tried first and dropped the same day: it reversed the order inside a zone (with Cf drawn, a model year with no rain
ended up far wetter than one of 480 mm). With the 60% floor, a place with even rain through the year keeps its order to
within one blend step. There are a few exceptions, chiefly in tropical monsoon zones and where no step from 60% up
fits. On the real
Earth, with observed zones as the drawn map, the yearly rain error is 289 mm for the smallest blend, 270 twice as far
and 224 with the floor. Temperature gets worse if bent further, so it is left alone.

A full blend is the textbook year, so a fit always exists. A zone with no rule (H, or a key's own invented code) keeps
the model's months. The size of the smallest blend, 0 to 1 for temperature plus 0 to 1 for rain, is the **stretch**:
how badly the drawn zone and the model disagree. The rain added by the floor does not count toward it.

In the trial every drawn cell on both realms fitted, in 0.3 to 0.4 s per world:

|                                                     | Ixnay          | Eurth          |
| --------------------------------------------------- | -------------- | -------------- |
| Land already in the exact drawn zone                | 33.5%          | 23.1%          |
| Land already in the drawn main group                | 55.7%          | 52.7%          |
| Mean temperature change, median and 90th percentile | 0.0 and 3.7 °C | 0.6 and 7.8 °C |
| Cells with a stretch above 0.8                      | 5.2%           | 11.2%          |

### 4. What is stored

**The model's own months are stored, and fitting happens when they are read [call].** So a climate zone edit is right
at once with no rebuild, and a point beside a border follows the zone it is really in.

- One file per realm and version: a 0.5° grid (720 × 360) with twelve temperatures, twelve rains and the height used.
  It is uncompressed with a fixed layout, so reading a place reads a few bytes. About 13 MB.
- It sits with the realm's raster files. The realm's map settings record its version. Only the current and previous
  versions are kept.
- **The server works it out from the realm's heights, for generated worlds too [call].** The world bundle does not
  change, and no climate numbers are accepted from a browser.
- Warmth and rainfall are found the same way for every realm: the build tries a few values of each and keeps the pair with
  the least total stretch **[call]**. A realm that already has a pair keeps it unless another lowers the mean stretch by
  more than 0.01, because the scores lie close and a small land edit could otherwise move every temperature. The
  generator's saved settings are not used, because a realm's climate layer may have been replaced since. In the trial, 3 °C cooler scored best on both realms of the four settings tried.
- A realm with land but no heights is treated as flat at sea level.

**When it runs:** a new pipeline step, `climate`, directly after `relief`. It is queued with `relief` after a terrain
edit and runs after a generated world is applied. If it fails, the map and the previous climate file stay as they were,
and the job reports it.

**On the production box:** allowed up to 10 s and 500 MB for one realm, measured on the dev machine **[call]**. The trial's
whole run, without the warmth and rainfall search, took 0.75 to 0.9 s and peaked under 190 MB. If the finished step goes
over, it is made lighter (the search can use a sample of cells); an offline upload path is not part of this design.

### 5. "What's here"

```
What's here
12.40° N, 33.10° E

Elevation     Lowlands (about 300 m)
Climate       Subtropical Dry Summer (Cs)
Temperature   about 16 °C, from 8 °C in January to 25 °C in July
Rain          about 620 mm a year, wettest in December
              [small chart: 12 rain bars with a temperature line]
Country       ...
```

- The server reads the months, corrects temperature for the height difference between the grid and the exact point, fits
  them to the zone found at that point, then rounds: whole degrees, and rain to 10 mm. Only rounded values leave the
  server.
- Every realm says "about" **[call]**: generated worlds are estimates too.
- The chart has a text equivalent for screen readers and uses the existing chart components and Facet tokens.
- No rows at sea, or where the realm has no climate file.

### 6. The country card

"Mean temperature" and "Rain a year" become averages of the fitted values over the country's grid points, or one point
inside it when the country is too small to contain any **[call]**. The rough formula is deleted. Without a climate file
the two rows are left out.

### 7. The stretch list

A "Climate check" list in the map editor's outline, beside the existing attention list
(`src/components/maps/editor/outline/AttentionList.tsx`), for people with the realm's `map_coastline` power **[call]**. It
works on every realm, Ixnay included; the "Generate world" page would not, because it is closed to Ixnay.

```
Climate check                                   14 places
Wetter than drawn    Bw desert      210,000 km²   Show
Colder than drawn    Cf humid        95,000 km²   Show
```

- It lists places with a stretch above 0.8 **[call]**. Cells with the same zone and reason that share an edge or a corner are one entry,
  largest first, at most 50.
- Each entry says why, judged by the smallest blends, never by the rain the floor added. A yearly mean temperature over
  10 °C off, bent at least as much as the rain, says **warmer or colder** first. Otherwise rain is at fault when it had
  to bend and also bent at least as much as temperature, or the model's yearly rain is under half or over twice the
  yearly rain at its smallest blend, or the yearly mean temperature moved by 1 °C or less. Then the entry says
  **seasons** if the textbook's monthly shape at the model's own yearly rain would meet the rule, else **wetter or
  drier**. Otherwise it says **warmer or colder** if the mean moved by more than 1 °C, else **seasons**.
- "Show" moves the map there. Nothing is fixed automatically and nothing blocks saving.
- It is recalculated by the climate step, and after a climate zone edit.

## Limits

- **Preview:** under 2 s in all. The `perf:atlas` limits move to fit the extra work **[call]**:

  |                  | Measured 2026-10-12 | Limit today | New limit |
  | ---------------- | ------------------- | ----------- | --------- |
  | First generation | 874 ms              | 1,000 ms    | 1,300 ms  |
  | Reroll           | 687 ms              | 900 ms      | 1,200 ms  |
  | Climate restart  | 139 ms              | 250 ms      | 400 ms    |

- **Same seed, new climate.** A saved recipe run again gives different zones, rivers and nation starts, so the generator
  version goes up. Applied worlds are stored and do not change.
- **Presets may be retuned [call].** Their warmth and rainfall were chosen for the old model. Presets in the database keep
  their old values until someone republishes them in World Studio, so that is a deploy step.
- **No SQL.** The owner's deploy steps are one `climate` run for Ixnay, one for Eurth, and republishing the Ixnay and
  Eurth presets if their values changed.
- The repo's code limits apply (complexity under 22, no `any` or `unknown`, `bun` only).

## Acceptance

**Earth score.** The fixture gains the full Kottek codes, so the test scores main groups and two-letter classes.

|                  | Today | Trial, whole world | Trial, on the half it was not tuned on | Must reach |
| ---------------- | ----- | ------------------ | -------------------------------------- | ---------- |
| Main group       | 67.9% | 69.4 to 72.1%      | 67.2 to 74.6%                          | 70%        |
| Two-letter class | 40.0% | 44.8 to 53.2%      | 42.7 to 53.2%                          | 50%        |

The marks apply to the whole world. On strips a tuning did not use, the main group must also be no lower than today's
rules score on the same strips **[call]**.

Regions, main group, whole world. The trial column is its range over four tunings:

| Region                   | Today | Trial     | Must reach                        |
| ------------------------ | ----- | --------- | --------------------------------- |
| Arabia                   | 24%   | 68 to 94% | 60%                               |
| Gobi                     | 29%   | 19 to 88% | 45%                               |
| Eastern US               | 14%   | 1 to 81%  | 40%                               |
| East China               | 25%   | 1 to 51%  | 40%                               |
| India                    | 41%   | 34 to 38% | 41%                               |
| Every other region below |       |           | no more than 3 points below today |

The regions are boxes of longitude, then latitude, scored by land area:

| Region       | Box                    | Today |     | Region            | Box                    | Today |
| ------------ | ---------------------- | ----- | --- | ----------------- | ---------------------- | ----- |
| Arabia       | 36 to 56, 14 to 30     | 24%   |     | Patagonia         | −73 to −63, −52 to −36 | 53%   |
| Gobi         | 90 to 115, 38 to 46    | 29%   |     | North-west Europe | −8 to 20, 44 to 58     | 47%   |
| Eastern US   | −95 to −72, 28 to 44   | 14%   |     | Siberia           | 70 to 130, 52 to 68    | 97%   |
| East China   | 108 to 122, 22 to 38   | 25%   |     | Sahara            | −10 to 32, 17 to 29    | 81%   |
| India        | 70 to 88, 8 to 28      | 41%   |     | Australia         | 114 to 152, −37 to −14 | 77%   |
| Western US   | −122 to −104, 32 to 48 | 30%   |     | Amazon            | −70 to −50, −10 to 2   | 100%  |
| Central Asia | 50 to 80, 36 to 48     | 35%   |     |                   |                        |       |

"Today" comes from the trial's scorer, so the builder first reproduces it with the new test
and records any difference before changing the model.

No single trial tuning met all of these. If the builder cannot either, the step stops there and the best result goes to
the owner with the numbers; the pass marks are not lowered quietly. Tuning uses alternate 30° strips of longitude and
reports the score on the other strips, so a lucky fit shows.

**Real numbers.** Add a second fixture of observed monthly temperature and rain on a coarse grid, from an openly licensed
source with attribution. The first passing build sets the error limits, which may then only fall.

**Everything else:**

- Every textbook year meets its own zone's rules in both hemispheres.
- For every coded grid cell on Ixnay and Eurth, the fitted months classify as the drawn zone: 100%.
- The drawn climate layers are identical before and after a build.
- The Ixnay and Eurth presets' climate mixes are no further from the stored realms than today. Both sides are measured with
  `measureWorld`; the distance is the sum of the absolute differences over the seven groups, on the average of seeds 17,
  34, 51, 68, 85 and 102. The earth-like preset has no reference and is only reported.
- No existing country's stats change.
- "What's here" is checked in a browser on Ixnay, Eurth and one generated world, on desktop and phone.
- `src/lib/worldgen/README.md` and `docs/systems/maps.md` describe the new behaviour.

## Left to the builder

- The exact rain and wind formulas, and their tuned values.
- The textbook year for each code, as long as it meets its rules.
- File layout details, and how the 90 km cells are smoothed onto the 0.5° grid.
- How a country's average joins grid points to zones, provided one card request stays fast.
- The exact look of the climate check list.
- The order of work. Suggested: zone rules and fitting, then the model with the Earth score, then storage, then the
  screens.
