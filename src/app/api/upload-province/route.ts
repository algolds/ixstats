/**
 * Province Upload API Route
 *
 * Handles province SVG/PNG file uploads via multipart FormData.
 * Country-owner accessible (not admin-only like the world SVG upload).
 * Stores the file content in the database and returns the upload ID.
 */

import { NextRequest, NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { rateLimiter } from "~/lib/cache";
import { isAdminClerkUser } from "~/server/shared/admin-access";
import { db } from "~/server/db";
import { createHash } from "crypto";
import { extractSvgMetadata } from "~/lib/flags/svg-parser";
import { sniffFile } from "~/lib/wiki-os/core/file-sniff";
import { oversizedUploadResponse } from "~/server/shared/request-size";
import { internalErrorResponse } from "~/server/shared/route-errors";

const MAX_FILE_SIZE = 20 * 1024 * 1024; // 20MB (smaller than world map's 50MB)
const VALID_EXTENSIONS = [".svg", ".png"];

/**
 * ".png" or ".svg" from the file's own bytes (`sniffFile`), null for anything else. An SVG the sniffer finds unsafe is
 * still an SVG here: it is stored for the province parser, never served.
 */
function sniffedProvinceExtension(bytes: Uint8Array): string | null {
  const sniffed = sniffFile(bytes);
  if (!sniffed.ok) return sniffed.code === "unsafe-svg" ? ".svg" : null;
  if (sniffed.file.kind === "png") return ".png";
  return sniffed.file.kind === "svg" ? ".svg" : null;
}

export async function POST(request: NextRequest) {
  try {
    // Auth check — country owner or admin
    const session = await auth();
    if (!session?.userId) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    // Rate limit uploads: each one stores up to 20MB in Postgres
    const rateLimitResult = await rateLimiter.check(session.userId, "file_upload");
    if (!rateLimitResult.success) {
      const retryAfter = Math.ceil((rateLimitResult.resetAt.getTime() - Date.now()) / 1000);
      return NextResponse.json(
        { error: "Rate limit exceeded. Please try again later.", retryAfter },
        { status: 429, headers: { "Retry-After": String(retryAfter) } }
      );
    }

    // Refuse an oversize body by its Content-Length before formData() buffers it
    const tooLarge = oversizedUploadResponse(request, MAX_FILE_SIZE);
    if (tooLarge) return tooLarge;

    // Parse multipart form data
    const formData = await request.formData();
    const file = formData.get("file") as File | null;
    const countryId = formData.get("countryId") as string | null;

    if (!file) {
      return NextResponse.json({ error: "No file provided" }, { status: 400 });
    }
    if (!countryId) {
      return NextResponse.json({ error: "Country ID required" }, { status: 400 });
    }

    // Validate file extension
    const ext = "." + file.name.split(".").pop()?.toLowerCase();
    if (!VALID_EXTENSIONS.includes(ext)) {
      return NextResponse.json(
        { error: `Invalid file type. Must be one of: ${VALID_EXTENSIONS.join(", ")}` },
        { status: 400 }
      );
    }

    // Validate file size
    if (file.size > MAX_FILE_SIZE) {
      return NextResponse.json({ error: "File too large (max 20MB)" }, { status: 400 });
    }

    // Verify country ownership (unless system owner or admin)
    const isAdmin = await isAdminClerkUser(session.userId);
    if (!isAdmin) {
      // Check if user owns this country via User.countryId
      const userProfile = await db.user.findUnique({
        where: { clerkUserId: session.userId },
        select: { countryId: true },
      });

      if (!userProfile) {
        return NextResponse.json({ error: "User profile not found" }, { status: 404 });
      }
      if (userProfile.countryId !== countryId) {
        return NextResponse.json({ error: "You do not own this country" }, { status: 403 });
      }
    }

    // Read file content
    const fileBuffer = await file.arrayBuffer();

    // The bytes must be what the name says: the import reads a ".png" upload as base64 PNG and anything else as SVG
    if (sniffedProvinceExtension(new Uint8Array(fileBuffer)) !== ext) {
      return NextResponse.json(
        { error: `The file's contents are not a valid ${ext.slice(1).toUpperCase()} image` },
        { status: 400 }
      );
    }

    const fileContent =
      ext === ".svg"
        ? new TextDecoder().decode(fileBuffer)
        : Buffer.from(fileBuffer).toString("base64"); // Base64 encode PNG

    // Hash for dedup check
    const fileHash = createHash("sha256").update(Buffer.from(fileBuffer)).digest("hex");

    // Dedup check: the caller's own earlier upload of the same file (the import refuses anyone else's)
    const existingUpload = await db.svgUpload.findFirst({
      where: {
        svgHash: fileHash,
        layerType: "province",
        uploadedBy: session.userId,
        status: { not: "rolled_back" },
      },
    });
    if (existingUpload) {
      // Return the existing upload so the wizard can reuse it
      return NextResponse.json({
        id: existingUpload.id,
        fileName: existingUpload.fileName,
        fileSizeBytes: existingUpload.fileSizeBytes,
        fileType: ext.slice(1),
        countryId,
        metadata: existingUpload.svgMetadata ?? {},
        reused: true,
      });
    }

    // Extract metadata for SVG files
    let metadata: Record<string, unknown> = { fileType: ext.slice(1), countryId };
    if (ext === ".svg") {
      try {
        const svgMeta = extractSvgMetadata(fileContent);
        metadata = { ...metadata, ...svgMeta };
      } catch {
        // Non-critical — metadata extraction failure is OK
      }
    } else {
      metadata.fileSize = file.size;
      metadata.encoding = "base64";
    }

    // Create upload record
    const upload = await db.svgUpload.create({
      data: {
        layerType: "province",
        fileName: file.name,
        fileSizeBytes: file.size,
        svgHash: fileHash,
        status: "pending",
        uploadedBy: session.userId,
        svgContent: fileContent,
        svgMetadata: metadata as any,
      },
    });

    return NextResponse.json({
      id: upload.id,
      fileName: upload.fileName,
      fileSizeBytes: upload.fileSizeBytes,
      fileType: ext.slice(1),
      countryId,
      metadata,
    });
  } catch (error) {
    return internalErrorResponse("UploadProvince", error);
  }
}
