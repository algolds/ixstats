import { previewFeed } from "~/lib/feed/preview-feed";

const items = (...sources: string[]) => sources.map((source, id) => ({ id, source }));
const ids = (list: { id: number }[]) => list.map((item) => item.id);

describe("previewFeed", () => {
  it("caps conversation and wiki rows and keeps the feed's order", () => {
    const feed = items("forum", "forum", "wiki", "activity", "thinkpages", "wiki", "activity");
    expect(ids(previewFeed(feed, 5))).toEqual([0, 2, 3, 4, 5]);
  });

  it("fills up from the capped rows when there is nothing else", () => {
    expect(ids(previewFeed(items("forum", "forum", "forum", "activity"), 3))).toEqual([0, 1, 3]);
  });

  it("returns a short feed whole", () => {
    expect(ids(previewFeed(items("forum", "forum"), 8))).toEqual([0, 1]);
  });
});
