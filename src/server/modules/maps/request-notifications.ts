/**
 * Map Edit Request Review Notifications (Batch 6: Working together):
 * Notifies the requesting player when their map edit request (border, region, city, or place)
 * is approved or rejected, including the reviewer's note.
 */
import type { PrismaClient } from "@prisma/client";
import { withBasePath } from "~/lib/base-path";

const EDIT_TYPE_LABELS: Record<string, string> = {
  border_adjust: "border adjustment",
  subdivision: "region edit",
  city: "city edit",
  poi: "place edit",
};

export interface ReviewNotificationInput {
  id: string;
  userId: string;
  countryId: string;
  editType: string;
  operation: string;
}

/**
 * Creates a platform Notification for the player who submitted `edit`, including the review note.
 * Best-effort: swallows notification write failures so an approved/rejected edit never fails to land.
 */
export async function notifyMapRequestReviewed(
  db: Partial<Pick<PrismaClient, "notification" | "country">>,
  edit: ReviewNotificationInput,
  status: "approved" | "rejected",
  reviewNote?: string | null
): Promise<boolean> {
  if (
    !edit.userId ||
    edit.userId === "system" ||
    typeof db.notification?.create !== "function"
  ) {
    return false;
  }
  try {
    const country =
      typeof db.country?.findUnique === "function"
        ? await db.country.findUnique({
            where: { id: edit.countryId },
            select: { name: true },
          })
        : null;
    const subject = EDIT_TYPE_LABELS[edit.editType] ?? "map edit";
    const nationPrefix = country?.name ? `${country.name}: ` : "";
    const trimmedNote = reviewNote?.trim();

    const title =
      status === "approved"
        ? `Map request approved (${subject})`
        : `Map request rejected (${subject})`;

    const baseMessage =
      status === "approved"
        ? `${nationPrefix}Your ${subject} request was approved and applied to the map.`
        : `${nationPrefix}Your ${subject} request was rejected.`;
    const message = trimmedNote ? `${baseMessage} Review note: ${trimmedNote}` : baseMessage;

    await db.notification.create({
      data: {
        userId: edit.userId,
        countryId: edit.countryId,
        title,
        message,
        description: trimmedNote ?? null,
        category: "governance",
        type: status === "approved" ? "success" : "warning",
        priority: "medium",
        severity: status === "approved" ? "informational" : "important",
        href: withBasePath("/mycountry/map-editor"),
        source: "map_edit_request",
        actionable: true,
        metadata: JSON.stringify({
          editId: edit.id,
          editType: edit.editType,
          operation: edit.operation,
          status,
          reviewNote: trimmedNote ?? null,
        }),
      },
    });
    return true;
  } catch (err) {
    console.error("[map-request-notify] Failed to create notification:", err);
    return false;
  }
}
