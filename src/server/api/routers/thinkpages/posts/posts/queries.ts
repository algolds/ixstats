import * as z from "zod";
import { createTRPCRouter, rateLimitedPublicProcedure } from "~/server/api/trpc";
import { TRPCError } from "@trpc/server";
import {
  accountInclude,
  canViewPost,
  pollInclude,
  postInclude,
  transformPost,
  withVisibleEmbeds,
} from "../../post-utils";

export const thinkpagesPostsPostsQueriesRouter = createTRPCRouter({
  // Get post details with replies
  getPost: rateLimitedPublicProcedure
    .input(z.object({ postId: z.string() }))
    .query(async ({ ctx, input }) => {
      const { db } = ctx;
      const viewerClerkUserId = ctx.auth?.userId ?? null;

      const post = await db.thinkpagesPost.findUnique({
        where: { id: input.postId },
        include: {
          ...postInclude,
          replies: {
            include: {
              ...accountInclude,
              reactions: true,
              mediaAttachments: true,
              ...pollInclude,
            },
            orderBy: { ixTimeTimestamp: "asc" },
            take: 50,
          },
        },
      });

      // Private/draft posts are owner-only; respond as if the post does not exist.
      if (!post || !canViewPost(post as any, viewerClerkUserId)) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Post not found",
        });
      }

      // Don't leak embedded parent/repost/replies the viewer couldn't read on their own.
      const transformed = transformPost(withVisibleEmbeds(post, viewerClerkUserId));

      return {
        ...transformed,
        replies: post.replies
          ? post.replies
              .filter((reply: any) => canViewPost(reply, viewerClerkUserId))
              .map((reply: any) => transformPost(reply))
          : [],
      };
    }),
});
