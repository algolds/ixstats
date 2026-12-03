# Halo: Facet UI contextual overlay and command palette

Halo is the contextual floating island and command palette for IxStates, providing quick search, notifications, quick settings, and domain-specific plugin overlays.

## What Halo is

`ShellHalo` mounts Halo top-centre above the content column (`left: var(--shell-sidebar-width)`, `right: var(--shell-inspector-width)`), leaving primary navigation to `AppSidebar` and `TabBar`. In its collapsed pill it shows the IxTime clock, greeting or active plugin breadcrumb, navigation loading feedback, and triggers for Search, Notifications, Settings, and the viewer's Account panel (`"mycountry"` mode). Expanding Halo morphs the frosted Lens capsule (`facet-lens facet-lens-frosted`) into a non-modal dialog (`role="dialog"`, `aria-modal="false"`) whose sections sit on solid wells (`HaloWell`) across built-in views and route-registered plugin views. On `/maps` the maps plugin (`src/components/halo/plugins/maps/MapsHalo.tsx`) adds the map's commands, a place search (a plugin's async `search`, listed after its commands) and the map's view settings (projection, 3D terrain) at the top of Halo's Settings; embedded maps (`?embed=true`) show no Halo.

## Versions

- **Last updated:** 2026-11-15
- **Version registry:** [`src/lib/buildVersion.ts`](../../src/lib/buildVersion.ts)
  - **Halo:** `INTERNAL_VERSIONS.systems.halo = 7`, `VERSIONS.systems.halo = 2` (`HALO_VERSION = "2"`)
  - **Facet design system:** `INTERNAL_VERSIONS.design.facet = 6`, `VERSIONS.design.facet = 3` (`FACET_VERSION = "3"`)
  - **Platform:** internal `1.5.6 "Lobster Crosby"` (Release Candidate), public `1.0.7 "Lobster Crosby"` (Stable)
- **System status:** Live; see [SYSTEM_STATUS.md](./SYSTEM_STATUS.md)

## Files

Generated from `find src/components/halo src/lib/halo -type f | sort`:

- `src/components/halo/HaloPrimitives.tsx`: `HaloProvider`, `useHaloSize`, `Halo`, and `HaloContainer` layout morph primitives
- `src/components/halo/HaloTourContext.tsx`: Guided tour step state and custom event dispatch for Halo walkthroughs
- `src/components/halo/HaloTourTooltip.tsx`: Anchored onboarding tooltip callout with skip and next controls
- `src/components/halo/country-actions.ts`: Shared `COUNTRY_ACTIONS` table and `countryProfilePath` helper used across country views
- `src/components/halo/halo-registry.ts`: Command types, `SystemActionId`, and `commandsFor` wrapper over `commandsFromApps`
- `src/components/halo/hooks.ts`: `useDynamicIslandState` hook wiring `haloReducer`, debounced queries, `searchCatalog`, server-synced `mark-all-read`, and global shortcuts
- `src/components/halo/index.tsx`: `CommandPalette` root component, the chromeless pull-down that opens the launcher, dialog focus management, outside-pointer dismiss, and deterministic size sync
- `src/components/halo/plugin-context.tsx`: `DIPluginRegistry` external store (`useSyncExternalStore`), `useDIPlugin`, and `useActiveDIPlugin`
- `src/components/halo/plugins/builder/BuilderHalo.tsx`: Plugin for `/builder` and `/mycountry/editor` exposing section jumps
- `src/components/halo/plugins/builder/index.ts`: Barrel export for `BuilderHalo` and builder plugin types
- `src/components/halo/plugins/builder/types.ts`: `BuilderHaloSection` and `BuilderHaloContext` interfaces
- `src/components/halo/plugins/builder/views/JumpToSectionView.tsx`: Expanded list of founding steps or editor anchors
- `src/components/halo/plugins/builder/views/index.ts`: Barrel export for `JumpToSectionView`
- `src/components/halo/plugins/mycountry/MyCountryHalo.tsx`: Plugin for `/mycountry` routes contributing contextual statecraft commands (`MYCOUNTRY_PLUGIN_COMMANDS`) to Halo Search while keeping Halo's center greeting wired to `AccountView`
- `src/components/halo/plugins/mycountry/index.ts`: Barrel export for `MyCountryHalo` and `MYCOUNTRY_PLUGIN_COMMANDS`
- `src/components/halo/plugins/sports/SportsLiveHalo.tsx`: Live match scoreboard pill and expanded broadcast view
- `src/components/halo/plugins/sports/index.ts`: Barrel export for `SportsLiveHalo`
- `src/components/halo/plugins/wiki/WikiHalo.tsx`: Wiki article breadcrumb, section jump popover, narrator controls, non-article Wiki workspace action, and lazy view registration
- `src/components/halo/plugins/wiki/accent.ts`: Contrast-safe Wiki accent colour resolver (`wikiAccent`, `accentMix`)
- `src/components/halo/plugins/wiki/components/PlayPauseMorph.tsx`: SVG play/pause icon morph for narrator transport controls
- `src/components/halo/plugins/wiki/components/WikiNarratorPlayer.tsx`: Audio narrator transport, chapter scrubber, and voice/speed/volume wells
- `src/components/halo/plugins/wiki/components/WikiSearchDropdown.tsx`: Inline debounced full-text Wiki article search input and results list
- `src/components/halo/plugins/wiki/components/WikiWorkspaceTab.tsx`: Article actions, collapsible outline, local drafts, and paused reading sessions
- `src/components/halo/plugins/wiki/components/index.ts`: Barrel export for Wiki Halo subcomponents
- `src/components/halo/plugins/wiki/index.ts`: Barrel export for `WikiHalo` and Wiki plugin views
- `src/components/halo/plugins/wiki/types.ts`: Narrator engine/voice constants, `LocalDraft`, and `PausedSession` types
- `src/components/halo/plugins/wiki/views/WikiNarratorView.tsx`: Dedicated Now Playing narrator expanded view
- `src/components/halo/plugins/wiki/views/WikiProfileView.tsx`: Focused Wiki workspace panel for paused sessions, recent pages, and auto-saving scratchpad notes
- `src/components/halo/plugins/wiki/views/WikiView.tsx`: Primary expanded Wiki workspace and narrator switcher view
- `src/components/halo/plugins/wiki/views/index.ts`: Barrel export for Wiki expanded views
- `src/components/halo/presets.ts`: Capsule `SizePresets` union, `SIZE_PRESETS`, and `DynamicIslandSizePresets` geometry table
- `src/components/halo/types.ts`: `DIPlugin`, `DIViewProps`, `ViewMode`, `SearchFilter`, `SearchResult`, and view prop interfaces
- `src/components/halo/views/CompactView.tsx`: Collapsed pill with center button, persistent right-rail Account trigger when a plugin owns center, toast peek, and right action rail
- `src/components/halo/views/ExpandedView.tsx`: Lazy-loaded view router (`next/dynamic`, `AnimatePresence mode="popLayout"`) switching built-in (`SearchView`, `NotificationsView`, `SettingsView`, `AccountView`) and `plugin:*` views
- `src/components/halo/views/LauncherApps.tsx`: The apps grid `SearchView` opens on before anything is typed (`launcherApps`: the sidebar's apps without its footer, in `TAB_BAR_PRIORITY` order, each in its own tint)
- `src/components/halo/views/NotificationsView.tsx`: Notifications tray (messages live in the Messages app, not Halo) with pinned pending national issues (`PendingIssuesRow`), unread counts, grouping, and swipe rows
- `src/components/halo/views/SearchView.tsx`: Accessible combobox/listbox command palette and search view; Halo's one launcher (apps grid first, typing searches apps with everything else)
- `src/components/halo/views/SettingsView.tsx`: Quick settings panel on `HaloWell`s: the active plugin's own settings first (`DIPlugin.settings`; the map's projection and 3D terrain on `/maps`), then appearance, sound, account settings, and Wiki reader preferences
- `src/components/halo/views/account/AccountView.tsx`: Expanded account panel (`"mycountry"` mode) switching between `MyCountry` (`NationSide`) and `Passport` (`PassportSide`) with remembered side in `localStorage`
- `src/components/halo/views/account/NationSide.tsx`: Shared `PosterHeader` (`MyCountryLogomark` Premium badge beside the country name, realm emblem pill), `VitalityStrip`, `EditNationMenu`, `ShareCountryButton`, 4-tile `ManageGrid` (`Manage MyCountry`), and `OpenIn` for the viewer's nation
- `src/components/halo/views/account/PassportSide.tsx`: Shared `PassportCompactFace` on a Facet Lens monogram and guilloché stage (`ixnayid.getMyPassportCard`), `NationSwitcher`, Wiki drafts, account shortcuts, and Sign out
- `src/components/halo/views/compact/HaloIconButton.tsx`: Compact pill icon button wrapping `Button` with tooltip and optional count dot
- `src/components/halo/views/compact/NarratorProgress.tsx`: Compact pill narrator progress ring
- `src/components/halo/views/index.ts`: Barrel export for `CompactView` and `ExpandedView`
- `src/components/halo/views/settings/SettingsControls.tsx`: `useLocalPref`, `ToggleSwitch`, and `SectionLabel` helpers for `SettingsView`
- `src/components/halo/views/shared/HaloViewParts.tsx`: Shared `HaloViewHeader`, `HaloCloseButton`, `HaloWell`, and `HaloEmpty` primitives
- `src/components/halo/views/tray/NotificationRow.tsx`: Swipeable alert row with expandable details in `NotificationsView`
- `src/components/halo/views/tray/PendingIssuesRow.tsx`: Pinned non-swipeable row for pending national issues (`api.nationalIssues.getPendingCount`) routing to `/mycountry/executive`
- `src/components/halo/views/tray/types.ts`: Notification item types, relative-time formatter, and category icon/colour helpers
- `src/lib/halo/commands-from-apps.ts`: Derives Halo command entries from `APPS` + `getVisibleApps`, `NAV_COMMAND_META`, and `EXTRA_HALO_COMMANDS`
- `src/lib/halo/halo-state.ts`: Pure `haloReducer` state machine (`HaloState`, `HaloEvent`, `INITIAL_HALO_STATE`)
- `src/lib/halo/search.ts`: Pure search indexing and ranking helpers (`buildIndex`, `indexPluginCommands`, `indexRealms`, `commandEntriesFor`, `searchCatalog`)

## Views and state

Halo open/close state is driven by `haloReducer` in [`src/lib/halo/halo-state.ts`](../../src/lib/halo/halo-state.ts) rather than separate boolean flags:

- **States (`HaloState`):**
  - `{ status: "compact" }`: collapsed pill (`mode === "compact"`).
  - `{ status: "expanded", view: ViewMode }`: open dialog rendering `"search"`, `"notifications"`, `"settings"`, `"mycountry"`, or `` `plugin:${string}` ``.
- **Events (`HaloEvent`):**
  - `{ type: "open", view }`: expands into `view` (or collapses if `view === "compact"`).
  - `{ type: "close" }`: returns to `{ status: "compact" }`.
  - `{ type: "toggle", view }`: closes if already expanded on `view`, otherwise opens `view`.
  - `{ type: "plugin-changed", firstView, pluginGone, availableViews }`: keeps built-in views untouched, collapses an open `plugin:*` view if the active plugin unmounts or drops that view key, and preserves an open `plugin:*` view while its key remains in `availableViews`.

Seven size presets remain in [`src/components/halo/presets.ts`](../../src/components/halo/presets.ts):

- **Compact (`width: "fit-content"`, `height: "auto"`):** `default`, `compactLong` (pill baseline), `compactTall` (active plugin pill), `wikiInline`.
- **Expanded (`width: min(<preset>px, calc(100vw - 24px))`, `height: "auto"`, `borderRadius: 24px`):** `medium` (`396px`, settings and compact plugin sheets), `tall` (`396px`, search, notifications, Account, Wiki), `ultra` (`630px` desktop / clamped to `calc(100vw - 24px)` on narrow viewports, expanded notifications or two-column Wiki reader settings).

When expanded, `CommandPalette` renders `role="dialog"` with `aria-modal="false"` and a mode-specific `aria-label` (`"Account"` for `"mycountry"`), moves focus into the dialog (the search input for `"search"`, or the first focusable control for other views), closes on outside `pointerdown` (ignoring portaled Radix popovers/menus), and restores focus to the trigger element on keyboard/button close. Every expanded view shares one inner frame (`p-3` outer padding, `12px` spacing, `HaloViewHeader`, and `HaloWell` sections with concentric `rounded-row` `12px` corners inside the `24px` island radius).

## Plugins

Routes and providers register contextual overlays through `useDIPlugin(plugin)` in [`src/components/halo/plugin-context.tsx`](../../src/components/halo/plugin-context.tsx), backed by `useSyncExternalStore`.

```typescript
export interface DIViewProps<F = unknown, C = unknown> {
  onClose: () => void;
  onSwitchMode?: (mode: ViewMode) => void;
  filter?: F;
  context?: C;
}

export interface DIAction {
  id: string;
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  onClick?: () => void;
  pluginView?: string;
  badge?: number;
}

interface DIBadge {
  color: string;
}

export interface PluginCommand {
  key: string;
  title: string;
  description?: string;
  keywords?: readonly string[];
  icon?: React.ComponentType<{ className?: string }>;
  run?: () => void;
  path?: string;
  pluginView?: string;
}

export interface DIPlugin<F = unknown, C = unknown> {
  id: string;
  priority?: number;
  center?: React.ReactNode;
  centerActions?: React.ReactNode;
  expandedViews?: Record<string, React.ComponentType<DIViewProps<any, any>>>;
  badge?: DIBadge;
  actions?: DIAction[];
  commands?: readonly PluginCommand[];
  accentColor?: string;
  filter?: F;
  context?: C;
}
```

### Registry rules

1. **Priority and ties:** `useActiveDIPlugin()` selects the registered plugin with the highest `priority` (default `0`). Comparison is strictly `>`, so when two plugins share a priority, the earlier entry in the `Map` keeps precedence.
2. **Token-guarded unregister:** `register(plugin)` mints a unique `Symbol(plugin.id)` token, and `unregister(id, token)` deletes the entry only when the stored token matches. During overlapping layout transitions where a new page mounts a plugin with the same `id` before the previous page's cleanup runs, the stale cleanup cannot evict the newer registration.
3. **Interactive controls in the pill:** `center` sits inside the pill's primary `<button>`, so plugins must place any interactive pill controls (popovers, play/pause buttons) in `centerActions`, which renders as a sibling outside the primary `<button>`.

```mermaid
flowchart TD
  subgraph Sources["Pages and global providers"]
    MC["MyCountryHalo (id: mycountry)"]
    WK["WikiHalo (id: wiki)"]
    BD["BuilderHalo (id: builder)"]
    SP["SportsLiveHalo (id: sports-live)"]
  end

  MC & WK & BD & SP -->|useDIPlugin| Reg["DIPluginRegistry (token-guarded Map)"]
  Reg -->|useActiveDIPlugin| Shell["CommandPalette"]
  Shell --> Pill["CompactView (center + centerActions + actions)"]
  Shell --> Dialog["ExpandedView (built-in and plugin:* views)"]
```

### Registered plugins

| Plugin           | `id`            | Priority                                   | Expanded views                                                                                                                     | Notes                                                                                                                                                             |
| ---------------- | --------------- | ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MyCountryHalo`  | `"mycountry"`   | `5`                                        | —                                                                                                                                  | Mounted on `/mycountry` routes; contributes `"Declare directive"` and MyCountry section commands (`MYCOUNTRY_PLUGIN_COMMANDS`) while keeping `AccountView` center |
| `WikiHalo`       | `"wiki"`        | `10` (`50` paused narrator, `100` playing) | `wiki` (`WikiView`), `profile` (`WikiProfileView` Wiki workspace), `narrator` (`WikiNarratorView` when narrator access is enabled) | Claims center pill only on specific articles or active narration; on non-article Wiki pages yields center to `AccountView` and exposes `"Wiki workspace"` action  |
| `BuilderHalo`    | `"builder"`     | `20`                                       | `sections` (`JumpToSectionView`)                                                                                                   | Mounted on `/builder` and `/mycountry/editor`; contributes `"Jump to <section>"` commands (`builderCommandsForSections`)                                          |
| `SportsLiveHalo` | `"sports-live"` | `100`                                      | `sports-live` (`SportsLiveView`)                                                                                                   | Mounted globally during live club matches; contributes `"Watch live"` (`plugin:sports-live`) and league standings commands                                        |

Whenever an active plugin claims Halo's `center` slot (`WikiHalo` on an article, `BuilderHalo`, or `SportsLiveHalo`), `CompactView` renders a compact `Account` button on Halo's right action rail so `AccountView` (`MyCountry | Passport`) remains 1 click away on every route. Search is Halo's one launcher (2026-12-03, replacing the separate `Apps` button and `NavTray` popover): with an empty query under `All` it opens on the apps grid (`LauncherApps`) with only `"On this page"` commands below it, and typing filters the apps and falls through to everything else. On chromeless routes without `AppSidebar` / `TabBar` (`/mycountry/map-editor`, `/admin/maps/*`) a downward pull on the pill opens it too.

## Command palette

Command entries derive from the sidebar navigation model (`APPS` and `getVisibleApps` in [`src/lib/navigation/app-sections.ts`](../../src/lib/navigation/app-sections.ts)) via [`src/lib/halo/commands-from-apps.ts`](../../src/lib/halo/commands-from-apps.ts) (`NAV_COMMAND_META` + `EXTRA_HALO_COMMANDS`). `FacetShell` passes `trayApps` (strict viewer visibility, for the launcher's apps grid) and `searchApps` (respecting admin tab toggles and role gates) down through `ShellHalo` into `CommandPalette`. Pure indexing, zero-query launcher curation, and ranking live in [`src/lib/halo/search.ts`](../../src/lib/halo/search.ts) (`buildIndex`, `indexPluginCommands`, `indexRealms`, `commandEntriesFor`, `searchCatalog`):

- **Zero-query launcher:** Opening `SearchView` (`⌘K`) with an empty query shows the apps grid and active `"On this page"` plugin commands under `All` (`searchCatalog` still curates up to 10 destinations there; the view keeps only the page commands, as the apps grid stands in for the rest), Wiki page actions + `Knowledge` navigation under `Wiki`, and up to 12 browsable entries under `Countries`, `Realms`, and `Commands`.
- **Active plugin commands first (`"On this page"`):** Commands exposed on `activePlugin.commands` rank at the top of `"all"` (limit 3), `"commands"` (limit 12), and `"wiki"` when `WikiHalo` is active (limit 3), keyed as `plugin-${pluginId}-${key}` and badged `"On this page"`.
- **Open realm search (`"Realm"`):** Under `"all"` and `"realms"`, `hooks.ts` lazily fetches `api.realms.getSelectList` (1 query over `DIRECTORY_REALM_WHERE`, `staleTime: 30 * 60_000`) and matches open realms by name, slug, tags, or description (limit 3 under `"all"`, limit 12 under `"realms"`), routing to `/r/<slug>` with a `data-app="realms"` badge.
- **Viewer commands:** `commandEntriesFor({ isAdmin, signedIn, pathname, searchApps })` prepends viewer-specific entries (`Sign in` and `Sign up` when signed out, `Sign out` when signed in, plus `Country profile` when viewing `/countries/<slug>`) ahead of `commandsFromVisibleApps(searchApps)` (or `commandsFor(isAdmin)`) so they are not truncated under the 3-per-category `"all"` cap.
- **Per-filter limits and ordering:** `searchCatalog(query, filter, sources, { wikiFirst, pluginId })` returns up to 3 matches per source when `filter === "all"` and up to 12 when a single filter is selected (`All | Wiki | Countries | Realms | Commands`, capped at 12 total). Under `"all"`, results are ordered `[pluginMatches, realms, countries, commands, wiki]` by default, or `[pluginMatches, wiki, realms, countries, commands]` when `wikiFirst` is true (active Wiki plugin). Wiki queries run once the debounced query is at least 2 characters.
- **Initial filter on Wiki pages:** Opening Search checks `localStorage["wikios:dynamicSearchWiki"]` (default `true`); when enabled on a Wiki page, Search starts on the `"wiki"` filter, otherwise `"all"`.
- **Execution:** Plugin commands execute `cmd.run()`, open `plugin:${cmd.pluginView}`, or navigate to `cmd.path`; realm, country, and route entries navigate client-side via `navigateWithBasePath(path, router)` (preserving React state and Halo's layout morph); `#mycountry`, `#notifications`, and `#settings` switch Halo views; `actionId` entries (`toggle-theme`, `toggle-sound`, `toggle-compact`, `toggle-sidebar`, `daily-reward`, `open-feedback`, `mark-all-read`, `reload-data`, `random-wiki`, `sign-out`, `random-country`) run when activated via `Enter` or click (`mark-all-read` clears the client store and server notifications and invalidates their unread counts; messages are left to the Messages app).
- **Route verification:** [`src/tests/components/halo/halo-registry-routes.test.ts`](../../src/tests/components/halo/halo-registry-routes.test.ts) verifies that every derived palette and launcher app path resolves to a real `src/app/**/page.tsx` route without duplicates.

## Keyboard

Global shortcuts in `hooks.ts` and `FacetShell.tsx` listen only for modifier chords (plus `Escape` when Halo is open) and never call `preventDefault()` on unhandled keys, so page typing and `Tab` focus traversal are never blocked. Auto-repeated `keydown` events (`e.repeat`) on toggle chords and `Escape` are ignored.

| Key or chord                                       | Scope                                          | Behaviour                                                                             |
| -------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------- |
| `Cmd+K` / `Ctrl+K`                                 | Global (outside inputs, or inside Halo search) | Opens Search, or closes Halo if Search is already open                                |
| `Cmd+,` / `Ctrl+,`                                 | Global (outside text inputs)                   | Toggles Halo quick settings (`"settings"`)                                            |
| `Cmd+\` / `Ctrl+\`                                 | Global on shell routes (outside text editors)  | Smoothly collapses or expands `AppSidebar`                                            |
| `Escape`                                           | Search input or open Halo view                 | Clears non-empty search query first; otherwise closes Halo and restores trigger focus |
| `ArrowDown` / `ArrowUp`                            | Search input (`role="combobox"`)               | Cycles `aria-activedescendant` across result options and scrolls active row into view |
| `Enter`                                            | Search input (when not IME-composing)          | Closes Halo and executes or navigates to the active search result                     |
| `Alt+ArrowLeft` / `Alt+ArrowRight` (`←`/`→` empty) | Search input or filter `SegmentedControl`      | Cycles `All`, `Wiki`, `Countries`, `Realms`, and `Commands` filters                   |

## Motion

`HaloPrimitives.tsx` drives capsule expansion and collapse on the compositor via Motion layout projection (`layout` on the outer `facet-lens facet-lens-frosted` `motion.div`, `layout="position"` on the inner content wrapper), without `ResizeObserver` state writes or animated `width`/`height` keyframes. While `useNavigationLoading()` reports an in-flight route transition, the compact pill cross-fades a spinner into the Search button slot without shifting pill width.

All transitions import shared Facet motion tokens from [`src/lib/design/motion.ts`](../../src/lib/design/motion.ts) (`springSnappy` for the island morph and `HaloContainer`, `tweenFast` for micro-disclosures, `tweenExit` for exits, and `REDUCED_MOTION_FADE` when `useFacetReducedMotion()` is active). Under Reduce Motion (`prefers-reduced-motion: reduce`), the layout morph uses `{ duration: 0 }` (`data-reduced-motion="true"`) and view/peek swaps cross-fade opacity only via `REDUCED_MOTION_FADE`. Motion, z-index, shadow, and colour-mix rules are enforced by [`src/tests/architecture/halo-motion.test.ts`](../../src/tests/architecture/halo-motion.test.ts).

## Related docs

- [MyCountry Design & Statecraft Guide](./mycountry.md)
- [WikiOS System Guide](./wikios/WIKIOS.md)
- [ThinkPages forum](./forum.md)
- [Cards & Vault System](./cards.md)
- [Facet Design System](../reference/facet-design-system.md)
