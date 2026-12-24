import * as z from "zod";
import { createTRPCRouter, publicProcedure, protectedProcedure } from "~/server/api/trpc";
import { globalCache } from "~/lib/cache";
import {
  activityFeedItem,
  countryFeedUser,
  FEED_ACCOUNT_SELECT,
  hydrateCachedActivity,
  mergeReactionCounts,
  parseStoredJson,
  POLL_INCLUDE,
  rangeStart,
  thinkpagesFeedItem,
  withViewerPollVotes,
  dropMutedItems,
} from "./shared";
import { mutedKeywords } from "~/server/shared/privacy-permissions";
import { withVisibleEmbeds } from "~/server/shared/thinkpages-post-utils";

function countReactionTypes(reactions: Array<{ reactionType: string }>) {
  const counts: Record<string, number> = {};
  for (const { reactionType } of reactions) counts[reactionType] = (counts[reactionType] ?? 0) + 1;
  return counts;
}

export const activitiesFeedPersonalRouter = createTRPCRouter({
  // Get feed from the countries the user's country follows and the personas the user follows
  getFollowingFeed: protectedProcedure
    .input(z.object({ limit: z.number().min(1).max(50).default(30) }))
    .query(async ({ ctx, input }) => {
      try {
        const countryId = ctx.user?.countryId;

        // Followed countries (country → country follows need a country of your own)
        const follows = countryId
          ? await ctx.db.countryFollow.findMany({
              where: { followerCountryId: countryId },
              select: { followedCountryId: true },
            })
          : [];
        const followedIds = follows.map((f) => f.followedCountryId);

        // Followed personas, from any of the user's own personas
        const personaFollows = await ctx.db.thinkpagesFollow.findMany({
          where: { followerClerkUserId: ctx.auth.userId },
          select: { followedAccountId: true },
        });
        const followedAccountIds = [...new Set(personaFollows.map((f) => f.followedAccountId))];

        if (followedIds.length === 0 && followedAccountIds.length === 0) {
          return { activities: [], followingCount: 0 };
        }

        const cacheKey = `user_following_feed:${ctx.auth.userId}:${input.limit}`;
        const cachedData = await globalCache.get<{
          combinedActivities: any[];
          followingCount: number;
        }>(cacheKey);
        let combinedActivities: any[] = [];
        let followingCount = 0;

        if (cachedData) {
          // Hydrate Date objects from JSON cache
          combinedActivities = cachedData.combinedActivities.map((act) => ({
            ...hydrateCachedActivity(act),
            poll: act.poll
              ? { ...act.poll, endDate: act.poll.endDate ? new Date(act.poll.endDate) : null }
              : null,
          }));
          followingCount = cachedData.followingCount;
        } else {
          // Fetch ActivityFeed entries from followed countries
          const activityFeedEntries = followedIds.length
            ? await ctx.db.activityFeed.findMany({
                where: { countryId: { in: followedIds }, visibility: "public" },
                orderBy: { createdAt: "desc" },
                take: input.limit,
                include: { poll: POLL_INCLUDE },
              })
            : [];

          // Fetch ThinkPages posts from followed countries' personas and from followed personas
          const thinkpagesPosts = await ctx.db.thinkpagesPost.findMany({
            where: {
              visibility: "public",
              OR: [
                ...(followedIds.length ? [{ account: { countryId: { in: followedIds } } }] : []),
                ...(followedAccountIds.length ? [{ accountId: { in: followedAccountIds } }] : []),
              ],
            },
            orderBy: { ixTimeTimestamp: "desc" },
            take: input.limit,
            include: {
              account: {
                select: {
                  ...FEED_ACCOUNT_SELECT,
                  country: { select: { id: true, name: true, flag: true } },
                },
              },
              parentPost: { include: { account: { select: FEED_ACCOUNT_SELECT } } },
              repostOf: { include: { account: { select: FEED_ACCOUNT_SELECT } } },
              reactions: true,
              mediaAttachments: true,
              reposts: {
                select: { accountId: true },
              },
              _count: {
                select: {
                  replies: true,
                  reposts: true,
                },
              },
            },
          });

          // Batch fetch countries for activity entries
          const countryIds = [
            ...new Set(activityFeedEntries.filter((a) => a.countryId).map((a) => a.countryId!)),
          ];
          const countries =
            countryIds.length > 0
              ? await ctx.db.country.findMany({
                  where: { id: { in: countryIds } },
                  select: { id: true, name: true, leader: true, flag: true },
                })
              : [];
          const countryMap = new Map(countries.map((c) => [c.id, c]));

          combinedActivities = [];

          // Transform ActivityFeed entries (excluding user-specific votes)
          for (const activity of activityFeedEntries) {
            const metadata = parseStoredJson(activity.metadata, {}, "activity metadata");

            const country = activity.countryId ? countryMap.get(activity.countryId) : null;

            combinedActivities.push(
              activityFeedItem(activity, countryFeedUser(country), metadata, [])
            );
          }

          // Transform ThinkPages posts
          for (const post of thinkpagesPosts) {
            combinedActivities.push({
              ...thinkpagesFeedItem(post),
              rawPost: {
                ...withVisibleEmbeds(post, null),
                hashtags: post.hashtags ? JSON.parse(post.hashtags) : [],
                reactionCounts: mergeReactionCounts(
                  post.reactionCounts,
                  countReactionTypes(post.reactions)
                ),
                timestamp: post.isAutoGenerated
                  ? post.ixTimeTimestamp.toISOString()
                  : post.createdAt.toISOString(),
              },
            });
          }

          // Sort by timestamp and paginate
          combinedActivities.sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime());

          await globalCache.set(
            cacheKey,
            { combinedActivities, followingCount: followedIds.length + followedAccountIds.length },
            { ttl: 15 }
          );
          followingCount = followedIds.length + followedAccountIds.length;
        }

        // The viewer's muted words apply on top of the shared (cached) merge.
        combinedActivities = dropMutedItems(
          combinedActivities,
          await mutedKeywords(ctx.db, ctx.auth.userId)
        );
        const paginatedActivities = combinedActivities.slice(0, input.limit);

        const activitiesWithVotes = await withViewerPollVotes(
          ctx.db,
          ctx.auth?.userId,
          paginatedActivities
        );

        return {
          activities: activitiesWithVotes,
          followingCount,
        };
      } catch (error) {
        console.error("Error fetching following activity feed:", error);
        throw new Error("Failed to fetch following activity feed", { cause: error });
      }
    }),

  // Get country-specific activity feed combining ActivityFeed and ThinkPages posts
  getCountryActivity: publicProcedure
    .input(
      z.object({
        countryId: z.string(),
        limit: z.number().min(1).max(50).default(5),
        timeRange: z.enum(["24h", "7d", "30d", "90d"]).default("7d"),
        cursor: z.string().optional(),
      })
    )
    .query(async ({ ctx, input }) => {
      try {
        const fromDate = rangeStart(input.timeRange);

        // Get country data for context
        const country = await ctx.db.country.findUnique({
          where: { id: input.countryId },
          select: { id: true, name: true },
        });

        if (!country) {
          return { activities: [], nextCursor: undefined };
        }

        // Get ActivityFeed entries for this country
        const activityFeedEntries = await ctx.db.activityFeed.findMany({
          where: {
            countryId: input.countryId,
            createdAt: { gte: fromDate },
            visibility: "public",
          },
          orderBy: { createdAt: "desc" },
          take: input.limit,
        });

        // Get ThinkPages posts from country's accounts
        const countryAccounts = await ctx.db.thinkpagesAccount.findMany({
          where: { countryId: input.countryId },
          select: { id: true, username: true, accountType: true },
        });

        const accountIds = countryAccounts.map((acc) => acc.id);

        const thinkpagesPosts =
          accountIds.length > 0
            ? await ctx.db.thinkpagesPost.findMany({
                where: {
                  accountId: { in: accountIds },
                  createdAt: { gte: fromDate },
                  visibility: "public",
                },
                orderBy: { ixTimeTimestamp: "desc" },
                take: input.limit,
                include: {
                  account: {
                    select: {
                      username: true,
                      accountType: true,
                      verified: true,
                    },
                  },
                },
              })
            : [];

        // Combine and transform activities
        const combinedActivities: Array<{
          id: string;
          type: string;
          source: "activity" | "thinkpages";
          title: string;
          description: string;
          timestamp: Date;
          metadata?: any;
          engagement?: {
            likes: number;
            comments: number;
            shares: number;
          };
        }> = [];

        // Add ActivityFeed entries
        activityFeedEntries.forEach((activity) => {
          let metadata: any = {};
          try {
            if (activity.metadata) {
              metadata = JSON.parse(activity.metadata);
            }
          } catch (e) {
            console.warn("Failed to parse activity metadata:", e);
          }

          combinedActivities.push({
            id: activity.id,
            type: activity.type,
            source: "activity",
            title: activity.title,
            description: activity.description,
            timestamp: activity.createdAt,
            metadata,
            engagement: {
              likes: activity.likes,
              comments: activity.comments,
              shares: activity.shares,
            },
          });
        });

        // Add ThinkPages posts
        thinkpagesPosts.forEach((post) => {
          combinedActivities.push({
            id: post.id,
            type: "social",
            source: "thinkpages",
            title: (() => {
              const raw = post.content.replace(/\s+/g, " ").trim();
              return raw.length ? raw : `@${post.account.username} · ThinkPages`;
            })(),
            description: post.content,
            timestamp: post.isAutoGenerated ? post.ixTimeTimestamp : post.createdAt,
            metadata: {
              accountType: post.account.accountType,
              verified: post.account.verified,
              trending: post.trending,
            },
            engagement: {
              likes: post.likeCount,
              comments: post.replyCount,
              shares: post.repostCount,
            },
          });
        });

        // Sort by timestamp (most recent first) and limit
        combinedActivities.sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime());
        const limitedActivities = combinedActivities.slice(0, input.limit);

        return {
          activities: limitedActivities,
          nextCursor: undefined, // Could implement cursor-based pagination if needed
        };
      } catch (error) {
        console.error("Error fetching country activity:", error);
        return { activities: [], nextCursor: undefined };
      }
    }),
});
