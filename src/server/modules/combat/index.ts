/**
 * Combat module (realm time D3): the theatre from the map, engagements built from the defense model, the odds screen,
 * seeded commits and resolutions, force losses, and the cross-realm guard. Routers stay thin and call these.
 */
export { buildEngagement, normaliseOrders } from "./combat.engagement";
export { resetTheatreCache } from "./combat.theatre";
export { combatOdds } from "./combat.odds";
export {
  commitStrike,
  concludePvP,
  newBattleId,
  replayEngagement,
  sealPvP,
} from "./combat.commit";
export { combatSeed, ordersHash } from "./combat.seed";
export { resolveIntervention, sealIntervention } from "./combat.operations";
