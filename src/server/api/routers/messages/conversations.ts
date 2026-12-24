/**
 * Unified Messages Router — Conversations (Plan 163 Adapter)
 */

import * as z from "zod";
import {
  createTRPCRouter,
  readOnlyProcedure,
  rateLimitedMutationProcedure,
} from "~/server/api/trpc";
import { MAX_GROUP_PARTICIPANTS } from "~/server/modules/messaging";
import { actsAsAdmin, mapMessagingErrors, messagingFor } from "./_service";

const MessageFolderSchema = z.enum([
  "inbox",
  "personal",
  "diplomatic",
  "discussions",
  "groups",
  "system",
  "conversations",
  "archive",
  "trash",
  "thinktank",
  "wiki",
  "forum",
  "requests",
]);

/** The channels a user starts conversations in; the rest are written by the server alone. */
const UserSourceSchema = z.enum(["thinkshare", "diplomatic"]);

export const messagesConversationsRouter = createTRPCRouter({
  /**
   * Get conversations filtered by folder — server-side folder classification.
   */
  getConversationsByFolder: readOnlyProcedure
    .input(
      z.object({
        userId: z.string().optional().default(""),
        folder: MessageFolderSchema,
        limit: z.number().min(1).max(50).optional().default(20),
        cursor: z.string().optional(),
      })
    )
    .query(async ({ ctx, input }) => {
      const messagingService = messagingFor(ctx);

      return await messagingService.getConversationsByFolder(ctx.auth.userId, {
        folder: input.folder,
        limit: input.limit,
        cursor: input.cursor,
      });
    }),

  /**
   * Get single conversation by ID.
   */
  getConversation: readOnlyProcedure
    .input(z.object({ conversationId: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const messagingService = messagingFor(ctx);

      return await mapMessagingErrors(
        () => messagingService.getConversation(ctx.auth.userId, input.conversationId),
        { forbidden: "You are not a participant in this conversation" }
      );
    }),

  /**
   * Get unread counts per folder for the sidebar badges.
   */
  getFolderCounts: readOnlyProcedure
    .input(z.object({ userId: z.string().optional().default("") }).optional())
    .query(async ({ ctx }) => {
      const messagingService = messagingFor(ctx);

      return await messagingService.getFolderCounts(ctx.auth.userId);
    }),

  /**
   * Mark all conversations/messages as read for the current user.
   */
  markAllAsRead: rateLimitedMutationProcedure.mutation(async ({ ctx }) => {
    const messagingService = messagingFor(ctx);

    return await messagingService.markAllAsRead(ctx.auth.userId);
  }),

  /**
   * Create a conversation (source-aware).
   */
  createConversation: rateLimitedMutationProcedure
    .input(
      z.object({
        // The creator is added on top, so a group holds at most MAX_GROUP_PARTICIPANTS.
        participantIds: z
          .array(z.string().min(1))
          .min(1)
          .max(MAX_GROUP_PARTICIPANTS - 1),
        source: UserSourceSchema.optional().default("thinkshare"),
        name: z.string().max(200).optional(),
        conversationType: z.enum(["personal", "diplomatic", "official"]).optional(),
        diplomaticClassification: z
          .enum(["PUBLIC", "RESTRICTED", "CONFIDENTIAL", "SECRET", "TOP_SECRET"])
          .optional(),
        priority: z.enum(["LOW", "NORMAL", "HIGH", "URGENT", "CRITICAL"]).optional(),
        channelType: z.enum(["BILATERAL", "MULTILATERAL", "EMERGENCY"]).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const messagingService = messagingFor(ctx);

      return await mapMessagingErrors(
        () =>
          messagingService.createConversation(ctx.auth.userId, {
            participantIds: input.participantIds,
            subject: input.name,
            source: input.source,
            conversationType: input.conversationType,
            diplomaticClassification: input.diplomaticClassification,
            priority: input.priority,
            channelType: input.channelType,
            actorIsAdmin: actsAsAdmin(ctx),
          }),
        { forbidden: "You cannot start this conversation" }
      );
    }),
});
