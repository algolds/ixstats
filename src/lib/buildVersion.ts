// Version Registry — single source of truth for all platform version info.
//
// See revision.md ("IxStates Versioning & Release Architecture"). Every UI,
// API, changelog, diagnostic, and doc must read version info from here — no
// version strings hardcoded elsewhere.
//
// Granularity rules:
//   • Platform                     → Major.Minor.Patch + permanent epoch
//                                     release name + channel
//   • Apps / Engines / Systems /   → a single monotonic capability integer.
//     Design                         Increment only on a user-noticeable
//                                     capability leap; fixes ride the platform
//                                     patch + build id.
//
// Components that inherit the platform version (not independently versioned):
// IxForum, IxTime/IxnayID, Labs, Navigation Hubs.

import { BUILD_VERSION } from "./buildVersion.generated";

// Re-export so other files can import a stable module path.
export { BUILD_VERSION };

export type ReleaseChannel = "Developer" | "Alpha" | "Beta" | "Release Candidate" | "Stable";

// The internal registry: the versions the platform has actually reached. The docs (sync-reference-docs.ts),
// the Developer panel and anything stored (the engines stamp recipes and imports) read these. The public
// reveal shows VERSIONS below instead, which restarts every user-facing number at 1.0.
export const INTERNAL_VERSIONS = {
  platform: {
    major: 1,
    minor: 5,
    patch: 9,
    release: "Lobster Crosby",
    channel: "Release Candidate" as ReleaseChannel,
  },

  // Apps — own brand, ship/break independently.
  apps: {
    ixworld: 7, // v7: the country card (a short floating card on desktop, a sheet on phones, with Relations and State drawn on the map and one land border list; temperature and rain through the year and a climate check); v6: 7-slot World Editor toolbar (Build, Shape + Transform, context-aware Water & routes) with dynamic context-aware right inspector and dismissable attention tips, plus full Main Map overhaul (unified single-panel right inspector + mobile SnapBottomSheet, bottom-center search/coordinate jump/dismissable HUD pills, planet-aware geo math, server realm-isolation/PII/tile/export DoS hardening, WebGL/MapLibre lifecycle & theme sync fixes, and 0-skip React Compiler map surface); v5: unified interactive drawing engine across world sketches, region drawing, and interior rivers/lakes/routes with live snapping & Transform overlay (move/rotate/scale on globe), plus end-to-end World Editor security, geometry, interaction, and PostGIS performance hardening; v4: one Facet map editor for realm admins (six-tool rail, drill-down outline with Needs attention, one inspector, floating dock with shape drafts), a realm change log with guarded revert, realm-scoped approval of player border requests, one Import flow and the guided Generate world page; v3: PostGIS vector tiles for terrain, packed map data, ~1 MB first load; v2: modular authoring suite, responsive unified controls, shared lore atoms, and clean domain boundaries
    wikios: 1, // Canvas nests under WikiOS (see subSystems.canvas)
    exchange: 2, // v2: the treasury as a player (wealth fund, lending terms, trading as the treasury), #business press from ThinkPages, realm sector levers; v1: the market terminal at /exchange: front page and business news, markets, company, bond and nation pages, portfolio, nation bonds (2026-11)
    ixvault: 3, // v3: the collectathon hub (Wallet statement, Achievements, Cards, Store and Lorewards under one app, in the sidebar for everyone), the nightly Vault dividend, trophy cards; v2: type-safe domain models, atomic credit ledger, concurrency locks, and UTC calendar streak engine
  },

  // Engines — internal-only simulation cores (surfaced in the Dev panel).
  engines: {
    mycountry: 4, // nation-scoped deterministic sim; v4: grounded (real-data) issue generator + intent↔issues resistance rhythm
    concord: 2, // living-world sim (time, diplomacy, crises, NPCs)
    atlas: 6, // spatial foundation (worldgen, geo, maps) — powers IxWorld; v6: twelve months of temperature and rain from winds and rain belts that move with the sun, so a seed makes a different climate than under v5; v5: Copy-on-Write polygon snapping, TS 7.0 nominal types, zero-leak WebGL lifecycle, and Great-Circle distance primitives
  },

  // UI / feature systems — independent, user-facing.
  systems: {
    mycountry: 6, // public-facing executive command UI; v6: dedicated Country Editor architecture with Guided & Power mode toggle, inline click-to-edit fields, live diff indicators, and 10-level undo stack
    builder: 4, // v4: guided wizard stepper, progressive disclosure tiers, and archetype default engine
    thinkpages: 3, // v3: refined forum (author line with persona chips, prose-scale posts, one unread mark, home pass), Commons leather palette, every legacy URL removed; v2: full component modularization pass (<700 lines/file), domain sub-component suite, and centralized primitives
    achievements: 3, // incl. LoreWards / Wiki Awards; v3: moved into the Vault, nation achievements rebuilt around live MyCountry systems (real-time floors), new Wiki, Community, Cards, Lorewards and cross-platform achievements, Legacy achievements, tiered Loreward payouts with trophy cards; v2: automatic collector resync on page load
    stash: 1, // save-for-later wiki articles (was "LoreStash")
    repository: 2, // WikiOS Commons image explorer
    halo: 7, // global contextual overlay (was "Dynamic Island"); v7: layout-animated island morph with Reduce Motion and nav activity, sidebar-derived command palette and NavTray, "On this page" plugin commands, and open-realm search; v6: standard chrome glass with no glow; v5: modular views directory, comprehensive multi-domain command palette, keyword synonym indexing, and in-palette system execution
    onoma: 4, // name generation + linguistics studio; v4: codebase modularization, custom studio advanced conlang & phonotactics constraints
  },

  design: {
    facet: 6, // v6: global OS pass across every first-party app, editor, modal, and sheet, facet-chrome-subtle editor chrome, Facet style ratchets; v5: the Lens layer (refractive liquid glass with dispersion, FacetMaterial layer="lens"), scroll-linked hero depth; v4: five layers (canvas, pane, well, chrome, overlay), content types, tinted canvas, one layers.css (docs/reference/facet-design-system.md)
  },

  // WikiOS sub-systems (nested, not top-level).
  subSystems: {
    canvas: 1, // visual wiki editor
  },

  build: BUILD_VERSION,
} as const;

// The public registry (the 1.0 reveal, 2026-10): what every user-facing surface shows. Each public number
// restarts at 1; bump these from here on. The engines are internal-only and functional (stored world
// recipes are validated against ATLAS_ENGINE_VERSION), so they keep their internal numbers.
export const VERSIONS = {
  platform: {
    major: 1,
    minor: 0,
    patch: 10,
    release: "Lobster Crosby",
    channel: "Stable" as ReleaseChannel,
  },
  apps: { ixworld: 5, wikios: 1, ixvault: 1, exchange: 2 },
  engines: INTERNAL_VERSIONS.engines,
  systems: {
    mycountry: 1,
    builder: 1,
    thinkpages: 1,
    achievements: 1,
    stash: 1,
    repository: 1,
    halo: 2,
    onoma: 1,
  },
  design: { facet: 3 },
  subSystems: { canvas: 1 },
  build: BUILD_VERSION,
} as const;

// Derived display strings — the only thing UI components should import.

const p = VERSIONS.platform;
const ip = INTERNAL_VERSIONS.platform;

/** Internal platform version, e.g. "1.5.0" (diagnostics and docs; never shown to players). */
export const INTERNAL_PLATFORM_VERSION = `${ip.major}.${ip.minor}.${ip.patch}`;

/** Public platform version, e.g. "1.4 Lobster Crosby". */
export const APP_VERSION = `${p.major}.${p.minor} ${p.release}`;
/** Full SemVer platform string, e.g. "1.0.0". */
export const PLATFORM_VERSION = `${p.major}.${p.minor}.${p.patch}`;
/** Permanent epoch release name, e.g. "Lobster Crosby". */
export const RELEASE_NAME = p.release;
/** Current release channel, e.g. "Alpha" | "Beta". */
export const CHANNEL: ReleaseChannel = p.channel;

export type ChannelStatus = "developer" | "alpha" | "beta" | "rc" | "stable";

export interface ChannelTheme {
  name: ReleaseChannel;
  shortName: string;
  status: ChannelStatus;
  dotColor: string;
  textColor: string;
  borderColor: string;
  bgColor: string;
  badgeClass: string;
}

export const CHANNEL_CONFIG: Record<ReleaseChannel, ChannelTheme> = {
  Developer: {
    name: "Developer",
    shortName: "Dev",
    status: "developer",
    dotColor: "bg-purple-500",
    textColor: "text-purple-700 dark:text-purple-400",
    borderColor: "border-purple-500/25",
    bgColor: "bg-purple-500/10",
    badgeClass: "border-purple-500/30 bg-purple-500/15 text-purple-700 dark:text-purple-300",
  },
  Alpha: {
    name: "Alpha",
    shortName: "Alpha",
    status: "alpha",
    dotColor: "bg-amber-500",
    textColor: "text-amber-700 dark:text-amber-400",
    borderColor: "border-amber-500/25",
    bgColor: "bg-amber-500/10",
    badgeClass: "border-amber-500/30 bg-amber-500/15 text-amber-700 dark:text-amber-300",
  },
  Beta: {
    name: "Beta",
    shortName: "Beta",
    status: "beta",
    dotColor: "bg-sky-500",
    textColor: "text-sky-700 dark:text-sky-400",
    borderColor: "border-sky-500/25",
    bgColor: "bg-sky-500/10",
    badgeClass: "border-sky-500/30 bg-sky-500/15 text-sky-700 dark:text-sky-300",
  },
  "Release Candidate": {
    name: "Release Candidate",
    shortName: "RC",
    status: "rc",
    dotColor: "bg-teal-500",
    textColor: "text-teal-700 dark:text-teal-400",
    borderColor: "border-teal-500/25",
    bgColor: "bg-teal-500/10",
    badgeClass: "border-teal-500/30 bg-teal-500/15 text-teal-700 dark:text-teal-300",
  },
  Stable: {
    name: "Stable",
    shortName: "Stable",
    status: "stable",
    dotColor: "bg-emerald-500",
    textColor: "text-emerald-700 dark:text-emerald-400",
    borderColor: "border-emerald-500/25",
    bgColor: "bg-emerald-500/10",
    badgeClass: "border-emerald-500/30 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  },
};

/** Short release channel name, e.g. "RC" | "Beta" | "Alpha". */
export const CHANNEL_SHORT = CHANNEL_CONFIG[CHANNEL]?.shortName ?? CHANNEL;

export function getChannelStatus(channel: ReleaseChannel): ChannelStatus {
  return CHANNEL_CONFIG[channel]?.status ?? "beta";
}

// Apps (single integer, rendered as "v{n}").
export const IXWORLD_VERSION = String(VERSIONS.apps.ixworld);
export const WIKIOS_VERSION = String(VERSIONS.apps.wikios);
export const IXVAULT_VERSION = String(VERSIONS.apps.ixvault);
export const EXCHANGE_VERSION = String(VERSIONS.apps.exchange);

// IxForum is NOT independently versioned yet — it inherits the platform
// version (Major.Minor) until it is promoted to a first-class App.
export const IXFORUM_VERSION = `${p.major}.${p.minor}`;

// Engines (internal — surfaced in the Developer panel only).
export const MYCOUNTRY_ENGINE_VERSION = String(VERSIONS.engines.mycountry);
export const CONCORD_ENGINE_VERSION = String(VERSIONS.engines.concord);
export const ATLAS_ENGINE_VERSION = String(VERSIONS.engines.atlas);

// UI / feature systems (single integer).
export const MYCOUNTRY_VERSION = String(VERSIONS.systems.mycountry);
export const BUILDER_VERSION = String(VERSIONS.systems.builder);
export const THINKPAGES_VERSION = String(VERSIONS.systems.thinkpages);
export const ACHIEVEMENTS_VERSION = String(VERSIONS.systems.achievements);
export const STASH_VERSION = String(VERSIONS.systems.stash);
export const REPOSITORY_VERSION = String(VERSIONS.systems.repository);
export const HALO_VERSION = String(VERSIONS.systems.halo);
export const ONOMA_VERSION = String(VERSIONS.systems.onoma);

// Design system.
export const FACET_VERSION = String(VERSIONS.design.facet);

// WikiOS sub-systems.
export const CANVAS_VERSION = String(VERSIONS.subSystems.canvas);

// Welcome / onboarding modal versions (used for localStorage version-gating).
// These are FEATURE GATES, not product identity — keep them separate from the
// registry above. Bump one of these to re-show its welcome modal.

export const STASHES_WELCOME_VERSION = "1.0";
export const ATOMIC_WELCOME_VERSION = "1.0";
export const ATOMIC_ECONOMY_WELCOME_VERSION = "1.0";
export const MAP_EDITOR_WELCOME_VERSION = "1.1";
