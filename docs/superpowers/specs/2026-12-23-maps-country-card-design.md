# Maps country card, round 1

Status: built, pending the owner's review. Direction and build approach were approved by the owner on 2026-12-23.

Mockups: https://claude.ai/artifact/LgvhuM5NvUoqgmj2FR6gMA (private to the owner; boards "C"). Where a mockup and this
document differ, this document wins. In particular, Urcea has 5 land neighbours, not the 4 drawn.

Items marked **[call]** were chosen by the designer, not the owner.

## Intent

Clicking a nation on `/maps` opens a full-height sheet with three tabs of equal-weight tiles and pills. It looks
unrelated to the MyCountry actions sheet that opens from the same map, hides part of the map it describes, and
contradicts itself about borders.

Replace it with a short floating card that belongs to the same family as the MyCountry sheet, reads like WikiOS where it
shows prose, and uses the map to show relations and territory.

## Goals

- A player recognises the nation at once (flag, name, standing) and can still see it on the map.
- A player can walk from neighbour to neighbour without losing their place.
- Relations and State are shown on the map as well as listed.
- Every fact on the card agrees with every other fact on it.
- All four map panels (country, city or place, route, pin) share one frame.

## Non-goals

- The contents of the city, route and pin panels. That is round 2, with its own audit and mockups. Here they only move
  into the new frame.
- Diplomacy inside the card. It stays in the country actions sheet.
- The map editors and World Studio.
- Changing any gameplay number (see "Found, not fixed here").

## Anti-goals

- Two versions of the poster or the figures strip.
- A card that covers the nation it describes.
- A highlight, layer or filter that stays on the map after its page closes.
- Private alliances shown on the public card, even to their own members.

## Current state

| Piece | Where |
|---|---|
| Panel shell, desktop and phone | `src/components/maps/core/CountryInfoPanel.tsx`, `SnapBottomSheet.tsx` |
| Tabs and content | `CountryInfoContent.tsx`, `GeoProfileContent.tsx`, `components/CountryOverviewTab.tsx`, `components/CountryInfoTab.tsx`, `components/UnclaimedTerritoryView.tsx` |
| State and data | `hooks/useCountryInfoPanelState.ts`, `src/hooks/useCountryPanelData.ts` |
| Which panel is open | `components/MapInfoPanels.tsx`, `hooks/useMapState.ts` |
| Same frame hand-built again | `FeatureInfoPanel.tsx`, `RouteInfoPanel.tsx`, `MapPinInfoPanel.tsx` |
| Poster and strip to reuse | `PosterHeader`, `VitalityStrip` in `src/components/mycountry/dossier/CountryActionsHeader.tsx` |

`PosterHeader` has two sizes. `sheet` needs a Sheet around it, because it renders `SheetTitle`. `halo` is a rounded panel
with a plain heading and works anywhere.

## Approaches

1. **Reuse the MyCountry poster and strip (picked by the owner).** Both sheets share one header, so they can't drift
   apart. `PosterHeader` needs one more size.
2. **Build map-only versions.** Quicker to start, but leaves two lookalikes to maintain.

## Design

### 1. Shared frame

One component used by all four panels.

- **Desktop (640px and up):** a floating rounded card at the top right, inset from the edges, about 368px wide. It is as
  tall as its content, up to the height of the map, then its body scrolls.
- **Phone:** the same content inside the existing `SnapBottomSheet`. Peek shows the flag, name and figures; half shows
  the front page.
- **Material:** Lens, per Facet section 3 for cards that float beside content. Nested cards are Wells. No glass on glass:
  the figures strip is itself a Lens in the actions sheet, so it takes a solid surface here **[call]**.
- **Behaviour:** Close button and Escape. Pointer events don't reach the map. The card is a labelled region, not a modal,
  so the map stays usable.
- **Map controls:** the zoom and view controls that move aside for the panel today (`sm:right-[25rem]`) follow the new
  width.
- **Camera [call]:** selecting a nation centres it in the area the card leaves free: beside the card on desktop, above the
  sheet on a phone. Keep today's rule of zooming in to at least level 4 and never out.

### 2. Front page

Top to bottom:

1. Flag poster: name, realm pill, leader's handle when there is one, and region. Share and Close sit in the corner.
2. Standing, Population and GDP. Each opens its existing detail window. The strip's "Vitality" label reads "Standing"
   here and in the actions sheet, because the word shown is a standing **[call]**.
3. Five rows: Article, Economy, State, Relations, Land. Each has an icon, a title and a one-line summary from data already
   loaded. A summary whose data is missing is left out; the row stays.
4. Two buttons: **Open profile** (primary) and **Country actions**, which opens the existing sheet through
   `useOpenCountryActions`.

For the viewer's own nation, **Edit map** takes the place of Country actions **[call]**.

### 3. Pages

A row replaces the card body with its page. The header shrinks to Back, small flag, page title and Close.

| Page | Contents | Map |
|---|---|---|
| Article | Lead paragraphs in WikiOS reading style, a few pictures (open in the lightbox), section list. Sections and "Read the article" open in WikiOS. | No change |
| Economy | GDP, GDP per person, growth, economic tier, world rankings | No change |
| State | Government type, leader, capital, provinces, main cities | Provinces and cities of this nation |
| Relations | Land borders, sovereign or domains, public alliances, embassies | One group highlighted |
| Land | Continent and region, area, coastline, climate, elevation, rivers and lakes, resources, risks, geographic modifiers | No change |

**Land.** The continent and region chips move here from Overview. Choosing one still filters the map, and the existing
pill at the bottom of the map clears it **[call]**. This is the one map change that outlives its page, because the viewer
asked for it by name. Geographic modifiers show the stored values, not a fresh calculation that could
differ. They are for display only: no economy code reads them **[call]**.

Page data loads when the page opens, not when the nation is clicked. The hover prefetch stays limited to what the front
page needs.

**State.** Opening it turns on the subdivision and city overlays, limited to this nation. Choosing a province or city in
the list flies to it and keeps the card open **[call]**. Lists show the first six, then "Show all".

**Relations.**

- A segmented control switches between Borders, Domains, Alliances and Embassies. The chosen group is listed, highlighted
  on the map and fitted in view. Borders is first **[call]**: four groups at once would be unreadable.
- For a nation with a sovereign, the Domains group is titled "Sovereign" and shows it, with the relationship in words.
  Autonomy is written as a word, never a percentage: Full from 0.75, Broad from 0.5, Limited from 0.25, else Minimal
  **[call]**.
- A border row shows the length of the shared border, rounded to 10 km.
- Territory with no nation record counts as a neighbour (Carnland is one of Urcea's five). Choosing it opens the short card
  from section 5, and Back returns to Relations **[call]**.
- Alliances lists each public alliance with its members. Choosing one highlights its members. The endpoint
  (`getAlliances`) also returns private and secret alliances to a member's own player, so the card must filter on
  `visibility === "public"`.
- Embassies separates "Abroad" from "Hosted here". Closed embassies are left out.
- Group colours come from one map palette and differ in lightness as well as hue. Lists carry the same marker, so colour
  is never the only cue.

### 4. Moving around

- Choosing a nation in Relations opens the same page for that nation, and the same Relations group.
- Back retraces every step: page to front page, or nation to the previous nation and page. Back is a control in the card;
  the browser's Back button keeps its current behaviour **[call]**.
- Clicking a different nation on the map keeps the open page but starts a new Back history **[call]**.
- Choosing a city, place or route on the map while a nation is open shows that panel in the card's place. Closing it returns
  to the nation and page **[call]**.
- Escape goes back one step, and closes the card from the front page **[call]**.
- Leaving a page, closing the card, entering an editor or switching realm restores the viewer's own layers exactly as they
  were. If the viewer changes a layer themselves while a page is open, their choice wins.
- The address keeps following the selected nation as it does now. It doesn't record the page.

The navigation state (nation, page, relations group, history) is one reducer in `src/lib/maps/`, pure and tested.
`useMapState.ts` is already over the `useState` cap and must not grow.

### 5. States

| Situation | Card shows |
|---|---|
| Loading | The poster with the name already known, skeleton figures and rows; no layout jump |
| A page fails to load | "Couldn't load relations." and a Try again button, never an empty list |
| Missing fact (134 of 280 local nations have no capital) | "Not set" **[call]** |
| Empty group | One plain sentence, such as "No embassies yet." |
| Nation no player holds | The full card, with an "Unclaimed" badge |
| Territory with no nation record | A short card: name, article if there is one, location **[call]** |
| Wiki has no article, or can't be reached | The Article page says which of the two it is. The server swallows the difference today (`firstFound` in `countries.wiki.ts`) and must report it |
| Diplomacy hidden by the nation's privacy setting | Same as empty; the server doesn't say which |

### 6. Correct facts

**Borders.** Two queries feed the sheet and disagree. For Urcea in the local database:

| Source | Result | Why it is wrong |
|---|---|---|
| `getNeighbors` (Overview) | 10 | Counts any overlap. Oyashima, Metzetta and Daxia cross the 180° line, and their planar shapes stretch across the map |
| `getCountryGeoProfile` (Geography) | 2 | Measures only border points that match exactly, so nations whose outlines overlap slightly get a length of 0 |

Replace both with one server function that:

- reads `map_layers`, not `Country`, so territory without a nation record is included;
- uses the unwrapped geometry for **both** sides, as `UNWRAPPED_COUNTRY_GEOM` already does for one;
- measures the border within 0.01°, and drops results shorter than 1 km;
- returns feature id, nation id (or null), name, slug, flag, centroid and length.

Trialled on the local database: Urcea gives Burgundie 1,863 km, Carnland 1,280, Rhotia 1,235, Avonia 1,158 and Lapody 78.
Measured from the other side, Burgundie gives Urcea 1,859 km. Oyashima, which crosses 180°, gives only Metzetta (1,244 km)
and Thervala (985 km). Each of these three took under 100 ms; the slowest nation timed, Caphiria, took 156 ms. Keep the
`&&` index test that `spatial-index-prefilter.test.ts` requires.

**Coastline** is the perimeter minus shared borders, so it corrects itself once borders are right.

**Island.** `computeIsIsland` calls a nation an island if its coast is long for its area, even with neighbours. An island
is a nation with a coast and no land neighbours. Any other coastal nation is labelled "Coastline".

**Facet fixes included:** no percentage for autonomy, no pictures that grow on hover, no arrows typed into link text.

### 7. Accessibility

- Opening a page moves focus to its heading; Back returns focus to the row that opened it.
- Touch targets are at least 44px on touch screens.
- Page changes honour reduced motion.
- Text over the flag meets AA contrast for light and dark flags, in both themes.
- Lists name everything the map highlights, so nothing depends on seeing the map.

## Constraints

- Facet 5 (`docs/reference/facet-design-system.md`) and its ratchets, `check:compiler`, and the complexity limits in
  `CLAUDE.md`. No new `useMemo`, `useCallback` or `memo`.
- UI never imports server internals; the border function lives in `src/server/modules/maps/`.
- No database migration is needed.
- `PosterHeader` and `VitalityStrip` also serve the actions sheet and Halo. Both must look the same after the change,
  apart from the "Standing" label.
- Don't edit files under `src/components/wiki-os/`: that makes the WikiOS proof stale. Import from them only.
- No builds. Gates are the typechecks, Jest and lint.

## Done when

- Urcea lists the same 5 land neighbours everywhere on the card and isn't called an island. Burgundie doesn't list
  Oyashima. A nation that crosses 180° (Oyashima) lists only real neighbours.
- The reducer is tested for walking three nations and back, map clicks, Escape, realm switch and close.
- A test shows that a private alliance never reaches the card, including for a member's own player.
- Opening State or Relations and leaving by every route above restores the viewer's layers.
- Browser check of desktop and phone, light and dark, signed out and signed in, on: a large nation, a small island, a
  subject nation, the viewer's own nation, unclaimed territory, and a nation with no flag or article.
- City, route and pin panels work as before in the new frame.
- The old tab components, and any query left without a caller, are deleted.
- Check `docs/reference/revision.md` for whether the IxWorld version and changelog need a bump, and ask the owner.

## Left to the builder

Component names and file split, exact spacing, transitions, icons, highlight colours, and
whether highlights use feature state or a filtered layer.

## Found, not fixed here

These lie outside this card and need their own decision:

- The background job that stores each nation's geography (`profile-job.ts`) always passes 0 neighbours. Any nation with a
  coast is therefore stored as an island. For one with land neighbours, the stored trade and infrastructure cost
  modifiers that the Land page shows are 4% and 6% too high. No economy code reads them, so trade and costs in the game
  don't change. The new island rule doesn't change what that job stores.
- National issues (`src/lib/national-issues/neighbors.ts`) and the stored adjacency list (`src/lib/maps/adjacency.ts`)
  use the overlap test `getNeighbors` had before, so they can name neighbours across the 180° line.
- Some enclosed nations show a coastline. Coastline is the perimeter less the borders within 0.01°, so wider gaps
  between outlines count as coast. In the local clone: Volonia about 370 km, Chakailan 94, Netansett 37 and Telokona 9.
- Eileada borders itself in the local clone: the map has two active features with its outline, and only one is linked to
  the nation. Removing the spare feature fixes it. Production wasn't checked.
