# 🏛️ MyCountry Diplomacy Domain

**Last updated:** 2026-10-04

**Parent App Suite:** MyCountry Suite (`INTERNAL_VERSIONS.systems.mycountry` = 6, public v1)  
**Engine:** Concord Living-World Simulation Engine (`CONCORD_ENGINE_VERSION = 2`)  
**Primary Action:** `ALLIED` | **Domain Accent:** Cyan Blue (`#06B6D4` / `--color-cyan-500`)  
**Route:** `/mycountry/diplomacy` (Diplomacy Domain) | **Status:** 🟡 Partial: see [SYSTEM_STATUS.md](SYSTEM_STATUS.md); embassies, stances, cultural exchange and consent-based proposals / alliance invites (Diplomacy Inbox) work

The diplomacy domain handles international relations, embassy networks, cultural exchanges, multilateral alliances, foreign policy actions, diplomatic scenarios, and NPC reactions to cultural exchanges. Direct diplomatic communications route through **ThinkShare** (`/messages`).

---

## Architecture & Surfaces

### UI Surfaces

- `src/components/mycountry/shell/DomainSurface.tsx` (Diplomacy Domain) – Full-screen diplomacy view rendering `EmbassiesAndRelationsPanel`
- `src/components/mycountry/shell/rails/RelationsRail.tsx` – Relations context rail; every standing label comes from `getStandingBand` (`src/lib/diplomacy/relation-bands.ts`, relation strength 0-100)
- `src/components/mycountry/shell/DrillSheets.tsx` – Slide-over relations sheet
- `src/components/mycountry/domains/diplomacy/` – Embassy network (`embassy-network/`, `EmbassyCreatorSheet`, `EmbassyDetailSheet`), relations list, cultural exchange wizard/program, `DiplomaticEventsHub`, `ScenarioModal`, shared data
- `src/components/mycountry/domains/diplomacy/alliances/` – `AllianceDashboard`, `CollectiveActionsPanel` (alliance creation via `AllianceCreatorSheet`)
- `src/components/mycountry/domains/diplomacy/inbox/` – `DiplomacyInbox` (the owner-only **Inbox** tab of `EmbassiesAndRelationsPanel`), `useDiplomacyInboxCount`, and the unread count, shown on the Diplomacy tab of MyCountry's `DocumentRibbon` (`src/components/mycountry/shell/face/CommandDocument.tsx`) and on the Inbox tab

### Backend Routers

- `src/server/api/routers/diplomacy/core/` (`diplomaticCore`) – Relationships, stances (`setDiplomaticGoal`), follows, shared data, diplomatic options
- `src/server/api/routers/diplomacy/embassies/` (`diplomaticEmbassies`) – Establish, close, reopen, delete, profile, establishment cost
- `src/server/api/routers/diplomacy/cultural/` (`diplomaticCultural`) – Cultural exchanges, artifacts, votes, scenarios, NPC responses
- `src/server/api/routers/diplomacy/policies/` (`diplomaticPolicies`) – Foreign policy actions and alliances (create, invite, leave, collective actions, votes)
- `src/server/api/routers/diplomaticScenarios/` – Scenario templates and player choices
- `src/server/api/routers/npcPersonalities/` – NPC personality admin CRUD and assignment
- `src/server/api/routers/thinkpages/` & `src/server/api/routers/messages/` – ThinkShare unified messaging

---

## Data Models

Defined in `prisma/schema/diplomacy.prisma`:

- `DiplomaticRelation`: Bilateral relationship (`relationship` label, `strength` 0–100, `status`, per-side goals/stances)
- `Embassy`: Diplomatic mission with level, budget, influence, and reputation
- `EmbassyMission`: Mission records (cost, influence/reputation rewards) — no player-facing mission procedure is currently exposed
- `CulturalExchange` (+ participants, artifacts, scenarios, outcomes, votes): Cultural programs between a host and one or several invited nations (`participantCountryIds`, up to 50, all in the host's realm and within `maxParticipants`; `diplomaticCultural` exchange creation in `cultural/exchanges/core/mutations.ts`)
- `ForeignPolicyAction`, `BilateralTrade`, `Alliance` (+ members, actions, votes, documents)
- `DiplomaticEvent`: Timestamped historical record of treaties, expulsions, summits, and sanctions

---

## Core Diplomatic Engines

```mermaid
graph TD
    A[Player Action: Embassy / Foreign Policy / Alliance / Cultural Exchange] --> B[Diplomacy Router Mutation]
    B --> C[Update Relations, Embassies & Bilateral Records]
    B -->|Cultural exchanges| D[NPCPersonalitySystem Predicts NPC Participation]
    C --> E[generateDiplomaticNews → ThinkPages Headline]
    F[runDiplomaticDrift cron] -->|Stances / goals| C
```

### 1. Relation Drift & Stances (`src/lib/diplomacy/drift-cron.ts`)

Each side can set a diplomatic goal ("stance") via `diplomaticCore.setDiplomaticGoal`, also toward a partner it has only an embassy with: given `targetCountryId` and no relation yet, the first stance creates the `DiplomaticRelation` at the opening strength (`core/relations.ts`; same realm only, and an embassy is required); the scheduled `runDiplomaticDrift` job nudges relationship strength toward those goals. `src/lib/diplomacy/relation-bands.ts` maps raw strength to qualitative standing bands (shown on embassy cards), and `relative-development.ts` labels economic asymmetry between partners.

### 2. NPC Personality-Driven Auto-Response (`src/lib/diplomacy/npc-personality.ts`)

Computes 8 core traits (Assertiveness, Cooperativeness, Economic Focus, Cultural Openness, Risk Tolerance, Ideological Rigidity, Militarism, Isolationism) mapping to 6 behavioral archetypes. Today it predicts NPC participation in cultural exchanges (`diplomaticCultural.getNPCCulturalResponses`, `src/lib/diplomacy/npc-cultural-participation.ts`). See [NPC AI](./npc-ai.md).

### 3. Consent-based proposals & the Diplomacy Inbox

Cooperative foreign-policy actions (`free_trade`, `military_alliance`; `COOPERATIVE_FP_TYPES` in `src/lib/diplomacy/proposal-lifecycle.ts`) and alliance invites need the other side's consent. Hostile actions (`embargo`, `sanction`, `blockade`) are unilateral and enacted immediately.

| Step                             | Foreign-policy proposal (`ForeignPolicyAction`)                             | Alliance invite (`AllianceMember`)                                                                              |
| -------------------------------- | --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Issue                            | `proposeForeignPolicyAction` → `status: "proposed"`, no effects yet         | `inviteMember` (founder/leader) → inactive row, `status: "invited"`, records `invitedByCountryId` + `invitedAt` |
| Incoming list (target's owner)   | `getForeignPolicyProposals`                                                 | `getAllianceInvites` (includes `invitedBy`)                                                                     |
| Outgoing list (proposer's owner) | `getOutgoingForeignPolicyProposals`                                         | `getOutgoingAllianceInvites`                                                                                    |
| Answer (target's owner)          | `respondToForeignPolicyProposal` → `active` (effects applied) or `declined` | `respondToAllianceInvite` → member (`active`) or `declined`                                                     |
| Withdraw (proposer's owner)      | `withdrawForeignPolicyProposal` → `withdrawn`                               | `withdrawAllianceInvite` → `withdrawn`                                                                          |

- **Authorisation:** lists, answers and withdrawals go through `assertCountryWriteAccess` on the relevant country (target for answers, proposer for withdrawals). Invites issued before `invitedByCountryId` existed are treated as issued by the alliance's active founder/leaders.
- **Expiry:** pending items expire `PROPOSAL_TTL_DAYS` = 14 real days after issue (`createdAt` for proposals; `invitedAt`, falling back to `updatedAt`, for invites). Expiry is lazy: lists (including the public `getActiveForeignPolicies`) hide stale items, the inbox lists also mark them `expired`, answering or withdrawing a stale item marks it `expired` and fails with "…expired on YYYY-MM-DD without an answer", and a stale item no longer blocks a fresh proposal/invite. The `diplomatic-drift` cron also sweeps all stale items (`expireStaleDiplomaticProposals`, reported as `proposalsExpired` / `invitesExpired`) when that job is enabled. Every list result carries `expiresAt`.
- **Notifications** (`policies/notify.ts`, via `notificationAPI.create`, keyed on the owner's Clerk user id, `href: /mycountry/diplomacy`, gated by the `onDiplomaticEvent` notification toggle): the target's owner is notified when a proposal or invite arrives; the proposer's owner (for legacy invites, the alliance's founder/leaders) when it is accepted or declined. Failures are logged and never fail the mutation. Withdrawals and expiry send no notification.
- **UI:** the Inbox tab lists Incoming items with Accept / Decline and Outgoing items with their pending status, time left and Withdraw, with loading, empty and error (retry) states. It opens automatically once when something is waiting. Proposals are made from another nation's profile actions menu; invites from `AllianceDashboard`.

### 4. Unified Messaging (ThinkShare)

Diplomatic channels are `ThinkshareConversation` records carrying security classifications (`PUBLIC` → `TOP_SECRET`), message signatures, and encryption flags.

### 5. Who sees what

The nation's owner and privileged roles see everything; "outsiders" are everyone else, signed in or not.

- **Stances** show to a player of either nation in the relation; outsiders get `null`.
- **Foreign-policy proposals** show to the two nations until they take effect. Outsiders see enacted actions: active, lifted, or a hostile action that ran its course.
- **Alliances**: a private or secret alliance (`Alliance.visibility`) is not found by anyone but its members' players, is not announced in the news or activity feed, and leaves its wording off the foreign-policy actions it opens. An invited nation sees its invitation. Of a public alliance's actions (`getAllianceDashboard`), outsiders see only approved or active ones.
- **Scenarios**: outsiders see only completed ones.
- **`Country.hideDiplomaticOps`** (admin country panel) empties the nation's relations, foreign policy, summits, alliances, embassies and exchanges for outsiders (`isHiddenFromViewer`, `src/server/shared/profile-visibility.ts`).

### 6. Cultural exchanges

A nation hosts at most 3 open (planning or active) exchanges (`MAX_OPEN_EXCHANGES`). Start and end dates are days on the host realm's calendar, and the end date is the last day. The drift cron moves each exchange, and closes the embassy missions it created, by the host's realm clock (`cultural-exchange-lifecycle.ts`, `embassy-mission-sweep.ts`), so a paused realm's exchanges wait.

---

## Known Gaps

- **Proposal outcomes are not kept as history in the inbox.** Outgoing lists show pending items only; the proposer learns of an accept/decline through the notification. Expiry and withdrawal are not notified.
- **Proposing still uses the acting country** (`ctx.user.countryId`) rather than an explicit country id, so a player who owns several countries proposes as whichever one they are currently acting as.
- **Shared data is synthesised** and the cultural-exchange analysis shows randomised percentages in the UI.
- Embassy missions and upgrades were deleted (plan 312); no mission is playable.

---

## Related Documentation

- [NPC AI & Personality System](./npc-ai.md)
- [Crisis Events Management](./crisis-events.md)
- [Social & Collaboration System](./social.md)
- [MyCountry Command Suite](./mycountry.md)
- [API Reference: Diplomacy Routers](../reference/api-complete.md#intelligence--diplomacy)
