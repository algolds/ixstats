/**
 * Map import upload: the PNG/JPEG/SVG/GeoJSON file of a realm map import, or the gzip world bundle of the map
 * editor's World tab (kind "world", validated here), as multipart form data (field `file`), for the realm in
 * `?realm=<realm id>`. Site admins, the realm's founder and its officers with the Map power
 * (canImportRealmMap; Ixnay is admin-only, an archived realm is read-only). The body is refused by its
 * Content-Length before it is read when it is over the limit (MAX_MAP_IMPORT_BYTES), and again by the file's own
 * size. Returns the upload id the wizard passes to geoEditor.mapImport.start, with the file's kind and size. A stored
 * upload also starts the hourly pruning of old world bundles (map-import.prune.ts).
 */
import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { db } from "~/server/db";
import { rateLimiter } from "~/lib/cache";
import { MAX_MAP_IMPORT_BYTES } from "~/lib/maps/import/options";
import { oversizedUploadResponse } from "~/server/shared/request-size";
import { requireAdminSession } from "~/server/shared/route-auth";
import { canGenerateRealmWorld, canImportRealmMap } from "~/server/modules/realms/realms.access";
import { pruneWorldUploadsIfDue } from "~/server/modules/maps/map-import.prune";
import { acceptMapUpload } from "~/server/modules/maps/map-import.upload";
import { MapImportError } from "~/server/modules/maps/map-import.realm";

const STATUS: Record<MapImportError["code"], number> = {
  BAD_REQUEST: 400,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  BAD_GATEWAY: 502,
};

export async function POST(request: NextRequest) {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: "Authentication required" }, { status: 401 });

  const realmId = request.nextUrl.searchParams.get("realm") ?? "";
  const realm = realmId
    ? await db.realm.findUnique({
        where: { id: realmId },
        select: {
          id: true,
          ownerId: true,
          status: true,
          officers: { select: { userId: true, powers: true } },
        },
      })
    : null;
  if (!realm) return NextResponse.json({ error: "Unknown realm" }, { status: 404 });
  if (realm.status === "archived") {
    return NextResponse.json(
      { error: "This realm is archived and its map can't be changed" },
      { status: 400 }
    );
  }
  // Founders and map officers are recognised by their Clerk id; site admins by their session role.
  const member = { id: "", clerkUserId: userId, role: null };
  const officers = realm.officers ?? [];
  if (!canImportRealmMap(member, realm, officers) && !canGenerateRealmWorld(member, realm, officers)) {
    const admin = await requireAdminSession(
      "Only site admins, the realm's founder and officers with the Map import or World generate power upload maps"
    );
    if (admin instanceof NextResponse) return admin;
  }

  const limited = await rateLimiter.check(userId, "file_upload");
  if (!limited.success) {
    return NextResponse.json(
      { error: "Too many uploads. Try again in a minute." },
      { status: 429 }
    );
  }

  // Refuse an oversize body by its Content-Length before formData() buffers it
  const tooLarge = oversizedUploadResponse(request, MAX_MAP_IMPORT_BYTES);
  if (tooLarge) return tooLarge;

  try {
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File))
      return NextResponse.json({ error: "No file provided" }, { status: 400 });
    if (file.size > MAX_MAP_IMPORT_BYTES) {
      return NextResponse.json(
        { error: `File too large (max ${MAX_MAP_IMPORT_BYTES / 1024 / 1024}MB)` },
        { status: 413 }
      );
    }
    const info = await acceptMapUpload(new Uint8Array(await file.arrayBuffer()), file.name);
    // Old world bundles are cleared by the uploads that follow them, at most once an hour; this one does not wait
    void pruneWorldUploadsIfDue(db).catch((error: unknown) =>
      console.error("[MapImportUpload] Pruning old world bundles failed:", error)
    );
    return NextResponse.json(info);
  } catch (error) {
    if (error instanceof MapImportError) {
      return NextResponse.json({ error: error.message }, { status: STATUS[error.code] });
    }
    console.error("[MapImportUpload] Error:", error);
    return NextResponse.json({ error: "Upload failed" }, { status: 500 });
  }
}
