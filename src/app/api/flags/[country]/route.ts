// API endpoint for individual country flag retrieval using canonical flag resolver
import { NextRequest, NextResponse } from "next/server";
import { rateLimiter } from "~/lib/cache";
import { serverFlagResolver } from "~/lib/flags/server";
import { resolveRateLimitIdentifier } from "~/server/api/trpc/rate-limit-identity";

/** Public, and a name not seen before costs a Wikimedia Commons lookup. */
const FLAG_LIMIT = { maxRequests: 120, windowMs: 60_000 } as const;
const MAX_NAME_LENGTH = 200;

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ country: string }> }
) {
  let countryName = "";
  try {
    const resolvedParams = await params;
    countryName = decodeURIComponent(resolvedParams.country || "");

    if (!countryName || countryName.length > MAX_NAME_LENGTH) {
      return NextResponse.json({ error: "Country parameter is required" }, { status: 400 });
    }

    const clientId = resolveRateLimitIdentifier(request.headers, null);
    const limit = await rateLimiter.check(clientId, "country_flag", FLAG_LIMIT);
    if (!limit.success) {
      return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
    }

    const resolution = await serverFlagResolver.resolve(countryName);

    return NextResponse.json({
      country: countryName,
      flagUrl: resolution.isPlaceholder ? null : resolution.flagUrl,
      cached: resolution.cached,
      isLocal: false,
      isPlaceholder: resolution.isPlaceholder,
      timestamp: Date.now(),
    });
  } catch (error) {
    console.error(`[Flag API] Error getting flag for ${countryName}:`, error);

    return NextResponse.json(
      {
        error: "Failed to fetch flag",
        country: countryName,
        flagUrl: null,
        cached: false,
        isLocal: false,
        placeholder: false,
        timestamp: Date.now(),
      },
      { status: 500 }
    );
  }
}
