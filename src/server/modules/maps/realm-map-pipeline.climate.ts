/**
 * The pipeline's `climate` step: the realm's monthly temperature and rain (realm-climate.ts), worked out from the
 * elevation model the `relief` step before it left. It reads no art and needs no stored pipeline, and writes no map
 * layer. A dry run reports whether the stored climate would change; a realm with no land is skipped. The run holds the
 * realm's `map-import:<realmId>` lease (map-import.jobs.ts), which saving the climate needs.
 */
import {
  changedStatus,
  skipped,
  type StepContext,
  type StepReport,
} from "./realm-map-pipeline.context";
import { applyRealmClimate, planRealmClimate } from "./realm-climate";

export async function runClimateStep(ctx: StepContext): Promise<StepReport> {
  ctx.progress(0, "Working out the climate");
  const plan = await planRealmClimate(ctx.db, ctx.realm.id);
  if (!plan) return skipped("No land to work out a climate for");
  const { temperatureOffset, precipitationScale } = plan.settings;
  const layer = `climate: version ${plan.version}, warmth ${temperatureOffset} °C, rainfall ×${precipitationScale}`;
  if (!plan.changed) return { status: "unchanged", summary: `${layer}, unchanged`, details: [] };
  if (!ctx.dryRun) {
    ctx.progress(0.8, "Saving the climate");
    await applyRealmClimate(ctx.db, ctx.realm.id, plan);
  }
  return { status: changedStatus(ctx), summary: layer, details: [] };
}
