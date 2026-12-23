import { NextResponse } from "next/server";
import { serverFlagResolver } from "~/lib/flags/server";
import { api } from "~/trpc/server";
import { requireAdminSession } from "~/server/shared/route-auth";
import { internalErrorResponse } from "~/server/shared/route-errors";
import { ALL_REALMS } from "~/lib/realms/realm-ids";

export async function POST() {
  try {
    const denied = await requireAdminSession();
    if (denied instanceof NextResponse) return denied;

    console.log("[InitFlags] Starting flag cache initialization...");

    // Every realm's countries (ALL_REALMS is honoured for site admins only — ruling E-o)
    const allCountries = await api.countries.getAll({ limit: 1000, realm: ALL_REALMS });
    const countryNames = allCountries.countries.map((c: any) => c.name);

    console.log(`[InitFlags] Found ${countryNames.length} countries to process`);

    serverFlagResolver.prefetch(countryNames);

    return NextResponse.json({
      success: true,
      message: "Flag cache initialization started",
      countryCount: countryNames.length,
      timestamp: Date.now(),
    });
  } catch (error) {
    return internalErrorResponse("InitFlags", error);
  }
}
