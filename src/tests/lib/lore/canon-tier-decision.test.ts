import {
  decideTierChange,
  type Declaration,
  type DeclaredTier,
  type TierEditor,
  type TierState,
} from "~/lib/lore/canon-tiers";

type Input = Parameters<typeof decideTierChange>[0];

/** The remembered declaration defaults to what is in force, as it is for a page whose last edit declared what it has. */
function decide(input: Omit<Input, "remembered"> & { remembered?: Declaration }) {
  const { current } = input;
  const remembered = input.remembered ?? {
    base: current?.baseTier ?? "canon",
    commonCore: current?.commonCoreRatified ?? false,
  };
  return decideTierChange({ ...input, remembered });
}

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
      decide({
        current: canon,
        declared: draft(),
        editor: ed({ isSteward: true }),
        pageNations: ["u", "c"],
      }).base
    ).toEqual({ tier: "draft", status: "in_force", awaiting: [] });
    expect(
      decide({
        current: canon,
        declared: draft(),
        editor: ed({ isSteward: true }),
        pageNations: [],
      }).base.status
    ).toBe("in_force");
  });

  it("is in force for the owner of the page's only nation", () => {
    expect(
      decide({
        current: canon,
        declared: draft(),
        editor: ed({ ownedNations: ["u"] }),
        pageNations: ["u"],
      }).base.status
    ).toBe("in_force");
  });

  it("is pending on the other nations when the page is shared", () => {
    expect(
      decide({
        current: canon,
        declared: draft(),
        editor: ed({ ownedNations: ["u"] }),
        pageNations: ["u", "c"],
      }).base
    ).toEqual({ tier: "draft", status: "pending", awaiting: ["c"] });
  });

  it("is in force for an owner of every nation on a shared page", () => {
    expect(
      decide({
        current: canon,
        declared: draft(),
        editor: ed({ ownedNations: ["u", "c"] }),
        pageNations: ["u", "c"],
      }).base
    ).toEqual({ tier: "draft", status: "in_force", awaiting: [] });
  });

  it("awaits every nation on the page for a stranger or an unmapped editor", () => {
    expect(
      decide({ current: canon, declared: draft(), editor: ed(), pageNations: ["u"] }).base
    ).toEqual({ tier: "draft", status: "pending", awaiting: ["u"] });
    expect(
      decide({
        current: canon,
        declared: draft(),
        editor: ed({ userId: null }),
        pageNations: ["u", "c"],
      }).base
    ).toEqual({ tier: "draft", status: "pending", awaiting: ["u", "c"] });
  });

  it("goes to the stewards' queue alone on a page with no nation", () => {
    expect(
      decide({
        current: canon,
        declared: draft(),
        editor: ed({ ownedNations: ["u"] }),
        pageNations: [],
      }).base
    ).toEqual({ tier: "draft", status: "pending", awaiting: [] });
    expect(
      decide({
        current: canon,
        declared: draft(),
        editor: ed({ userId: null }),
        pageNations: [],
      }).base
    ).toEqual({ tier: "draft", status: "pending", awaiting: [] });
  });

  it("ignores owned nations that are not on the page", () => {
    expect(
      decide({
        current: canon,
        declared: draft(),
        editor: ed({ ownedNations: ["z"] }),
        pageNations: ["u"],
      }).base
    ).toEqual({ tier: "draft", status: "pending", awaiting: ["u"] });
  });

  it("carries a tier that is the same as the one declared and in force", () => {
    expect(
      decide({ current: canon, declared: plainCanon, editor: ed(), pageNations: [] }).base
    ).toEqual({ tier: "canon", status: "carried", awaiting: [] });
  });

  it("is in force on a page's first revision, whoever wrote it", () => {
    expect(decide({ current: null, declared: draft(true), editor: ed(), pageNations: [] })).toEqual(
      {
        base: { tier: "draft", status: "in_force", awaiting: [] },
        commonCore: "ratification_needed",
      }
    );
  });
});

describe("decideTierChange Common Core", () => {
  const cc: TierState = { baseTier: "canon", commonCoreRatified: true };
  const declaresCc: DeclaredTier = { base: "canon", commonCore: true, markers: [] };

  it("needs ratification when added, even by a steward", () => {
    expect(
      decide({
        current: canon,
        declared: declaresCc,
        editor: ed({ isSteward: true }),
        pageNations: [],
      }).commonCore
    ).toBe("ratification_needed");
  });

  it("is none when a declaration withdraws a pending add, or declares Common Core that is already ratified", () => {
    expect(
      decide({
        current: canon,
        declared: plainCanon,
        remembered: { base: "canon", commonCore: true },
        editor: ed(),
        pageNations: [],
      }).commonCore
    ).toBe("none");
    expect(
      decide({
        current: cc,
        declared: declaresCc,
        remembered: { base: "canon", commonCore: false },
        editor: ed(),
        pageNations: [],
      }).commonCore
    ).toBe("none");
  });

  it("is removed at once by a steward and pending for anyone else", () => {
    expect(
      decide({
        current: cc,
        declared: plainCanon,
        editor: ed({ isSteward: true }),
        pageNations: [],
      }).commonCore
    ).toBe("removed");
    expect(
      decide({
        current: cc,
        declared: plainCanon,
        editor: ed({ ownedNations: ["u"] }),
        pageNations: ["u"],
      }).commonCore
    ).toBe("removal_pending");
  });
});

describe("decideTierChange declarations", () => {
  const nonCanon: DeclaredTier = { base: "non_canon", commonCore: false, markers: [] };
  const rememberedNonCanon: Declaration = { base: "non_canon", commonCore: false };

  it("carries a marker the previous revision already declared, whoever edits and whatever is in force", () => {
    for (const editor of [
      ed(),
      ed({ userId: null }),
      ed({ ownedNations: ["u"] }),
      ed({ isSteward: true }),
    ]) {
      expect(
        decide({
          current: canon,
          declared: nonCanon,
          remembered: rememberedNonCanon,
          editor,
          pageNations: ["u"],
        }).base
      ).toEqual({ tier: "non_canon", status: "carried", awaiting: [] });
    }
  });

  it("treats a changed marker as a new declaration, even right after a rejected one", () => {
    expect(
      decide({
        current: canon,
        declared: draft(),
        remembered: rememberedNonCanon,
        editor: ed({ ownedNations: ["u"] }),
        pageNations: ["u"],
      }).base
    ).toEqual({ tier: "draft", status: "in_force", awaiting: [] });
    expect(
      decide({
        current: canon,
        declared: draft(),
        remembered: rememberedNonCanon,
        editor: ed(),
        pageNations: ["u"],
      }).base
    ).toEqual({ tier: "draft", status: "pending", awaiting: ["u"] });
  });

  it("is unchanged, which withdraws a pending change, when the marker is removed and canon is in force", () => {
    expect(
      decide({
        current: canon,
        declared: plainCanon,
        remembered: rememberedNonCanon,
        editor: ed(),
        pageNations: ["u"],
      }).base.status
    ).toBe("unchanged");
  });

  it("carries a Common Core marker that was declared before, in force or not", () => {
    const declaresCc: DeclaredTier = { base: "canon", commonCore: true, markers: [] };
    const declaredBefore: Declaration = { base: "canon", commonCore: true };
    expect(
      decide({
        current: canon,
        declared: declaresCc,
        remembered: declaredBefore,
        editor: ed(),
        pageNations: [],
      }).commonCore
    ).toBe("carried");
    expect(
      decide({
        current: { baseTier: "canon", commonCoreRatified: true },
        declared: plainCanon,
        remembered: { base: "canon", commonCore: false },
        editor: ed({ isSteward: true }),
        pageNations: [],
      }).commonCore
    ).toBe("carried");
  });
});
