import {
  decideTierChange,
  type DeclaredTier,
  type TierEditor,
  type TierState,
} from "~/lib/lore/canon-tiers";

const canon: TierState = { baseTier: "canon", commonCoreRatified: false };
const draft = (cc = false): DeclaredTier => ({ base: "draft", commonCore: cc, markers: [] });
const plainCanon: DeclaredTier = { base: "canon", commonCore: false, markers: [] };
const ed = (o: Partial<TierEditor> = {}): TierEditor => ({
  userId: "x",
  isSteward: false,
  ownedNations: [],
  ...o,
});

describe("decideTierChange base tier", () => {
  it("is in force at once for a steward, on any page", () => {
    expect(
      decideTierChange({
        current: canon,
        declared: draft(),
        editor: ed({ isSteward: true }),
        pageNations: ["u", "c"],
      }).base
    ).toEqual({ tier: "draft", status: "in_force", awaiting: [] });
    expect(
      decideTierChange({
        current: canon,
        declared: draft(),
        editor: ed({ isSteward: true }),
        pageNations: [],
      }).base.status
    ).toBe("in_force");
  });

  it("is in force for the owner of the page's only nation", () => {
    expect(
      decideTierChange({
        current: canon,
        declared: draft(),
        editor: ed({ ownedNations: ["u"] }),
        pageNations: ["u"],
      }).base.status
    ).toBe("in_force");
  });

  it("is pending on the other nations when the page is shared", () => {
    expect(
      decideTierChange({
        current: canon,
        declared: draft(),
        editor: ed({ ownedNations: ["u"] }),
        pageNations: ["u", "c"],
      }).base
    ).toEqual({ tier: "draft", status: "pending", awaiting: ["c"] });
  });

  it("is in force for an owner of every nation on a shared page", () => {
    expect(
      decideTierChange({
        current: canon,
        declared: draft(),
        editor: ed({ ownedNations: ["u", "c"] }),
        pageNations: ["u", "c"],
      }).base
    ).toEqual({ tier: "draft", status: "in_force", awaiting: [] });
  });

  it("awaits every nation on the page for a stranger or an unmapped editor", () => {
    expect(
      decideTierChange({ current: canon, declared: draft(), editor: ed(), pageNations: ["u"] }).base
    ).toEqual({ tier: "draft", status: "pending", awaiting: ["u"] });
    expect(
      decideTierChange({
        current: canon,
        declared: draft(),
        editor: ed({ userId: null }),
        pageNations: ["u", "c"],
      }).base
    ).toEqual({ tier: "draft", status: "pending", awaiting: ["u", "c"] });
  });

  it("goes to the stewards' queue alone on a page with no nation", () => {
    expect(
      decideTierChange({
        current: canon,
        declared: draft(),
        editor: ed({ ownedNations: ["u"] }),
        pageNations: [],
      }).base
    ).toEqual({ tier: "draft", status: "pending", awaiting: [] });
    expect(
      decideTierChange({
        current: canon,
        declared: draft(),
        editor: ed({ userId: null }),
        pageNations: [],
      }).base
    ).toEqual({ tier: "draft", status: "pending", awaiting: [] });
  });

  it("ignores owned nations that are not on the page", () => {
    expect(
      decideTierChange({
        current: canon,
        declared: draft(),
        editor: ed({ ownedNations: ["z"] }),
        pageNations: ["u"],
      }).base
    ).toEqual({ tier: "draft", status: "pending", awaiting: ["u"] });
  });

  it("is unchanged when the tier is the same", () => {
    expect(
      decideTierChange({ current: canon, declared: plainCanon, editor: ed(), pageNations: [] }).base
    ).toEqual({ tier: "canon", status: "unchanged", awaiting: [] });
  });

  it("is in force on a page's first revision, whoever wrote it", () => {
    expect(
      decideTierChange({ current: null, declared: draft(true), editor: ed(), pageNations: [] })
    ).toEqual({
      base: { tier: "draft", status: "in_force", awaiting: [] },
      commonCore: "ratification_needed",
    });
  });
});

describe("decideTierChange Common Core", () => {
  const cc: TierState = { baseTier: "canon", commonCoreRatified: true };
  const declaresCc: DeclaredTier = { base: "canon", commonCore: true, markers: [] };

  it("needs ratification when added, even by a steward", () => {
    expect(
      decideTierChange({
        current: canon,
        declared: declaresCc,
        editor: ed({ isSteward: true }),
        pageNations: [],
      }).commonCore
    ).toBe("ratification_needed");
  });

  it("is none when absent and not ratified, or declared again once ratified", () => {
    expect(
      decideTierChange({ current: canon, declared: plainCanon, editor: ed(), pageNations: [] })
        .commonCore
    ).toBe("none");
    expect(
      decideTierChange({ current: cc, declared: declaresCc, editor: ed(), pageNations: [] })
        .commonCore
    ).toBe("none");
  });

  it("is removed at once by a steward and pending for anyone else", () => {
    expect(
      decideTierChange({
        current: cc,
        declared: plainCanon,
        editor: ed({ isSteward: true }),
        pageNations: [],
      }).commonCore
    ).toBe("removed");
    expect(
      decideTierChange({
        current: cc,
        declared: plainCanon,
        editor: ed({ ownedNations: ["u"] }),
        pageNations: ["u"],
      }).commonCore
    ).toBe("removal_pending");
  });
});
