/**
 * canon.ts: WikiOS canon tiers and why-chains.
 *
 * `loreContext` is the reader's view of a page's lore (public, on the wiki read rate limit, never throws on a lore failure); the rest are the
 * owner and steward actions on a pending tier change. The rules live in the services.
 */
import * as z from "zod/v4";
import {
  createTRPCRouter,
  lightMutationProcedure,
  protectedProcedure,
  wikiReadProcedure,
} from "~/server/api/trpc";
import { requireWikiUserId } from "~/lib/wiki-os/auth";
import {
  acceptPendingTier,
  listTierQueue,
  rejectPendingTier,
  stewardRule,
} from "~/lib/wiki-os/services/canon-tier-service";
import { loreContext } from "~/lib/wiki-os/services/lore-context-service";

const articleInput = z.object({ articleId: z.string().min(1) });
const noteSchema = z.string().max(500);

export const wikiosCanonRouter = createTRPCRouter({
  loreContext: wikiReadProcedure
    .input(z.object({ title: z.string().min(1).max(255) }))
    .query(({ input }) => loreContext(input.title)),

  tierQueue: protectedProcedure.query(({ ctx }) => listTierQueue(requireWikiUserId(ctx))),

  acceptTier: lightMutationProcedure
    .input(articleInput)
    .mutation(({ input, ctx }) => acceptPendingTier(input.articleId, requireWikiUserId(ctx))),

  rejectTier: lightMutationProcedure
    .input(articleInput.extend({ note: noteSchema }))
    .mutation(({ input, ctx }) =>
      rejectPendingTier(input.articleId, requireWikiUserId(ctx), input.note)
    ),

  stewardRuleTier: lightMutationProcedure
    .input(articleInput.extend({ accept: z.boolean(), note: noteSchema.optional() }))
    .mutation(({ input, ctx }) =>
      stewardRule(input.articleId, requireWikiUserId(ctx), input.accept, input.note)
    ),
});
