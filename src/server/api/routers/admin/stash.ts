import { createTRPCRouter, adminProcedure } from "~/server/api/trpc";
export const adminStashRouter = createTRPCRouter({
  // Get stash statistics (real DB values)
  getStashStats: adminProcedure.query(async ({ ctx }) => {
    try {
      const [totalStashes, totalHighlights] = await Promise.all([
        ctx.db.stashItem.count(),
        ctx.db.stashAnnotation.count(),
      ]);
      return {
        totalStashes,
        totalHighlights,
      };
    } catch (error) {
      console.error("Failed to get stash stats:", error);
      throw new Error("Failed to retrieve stash statistics", { cause: error });
    }
  }),
});
