import {
  TOOL_SLOTS,
  borderModeFor,
  editorModeFor,
  shortcutTable,
  slotEnabled,
  variantDisabledReason,
  variantShortcutTable,
  slotForEditorMode,
  variantForBorderMode,
  variantForEditorMode,
  variantsFor,
  visibleSlotsFor,
  type SlotContext,
} from "~/lib/maps/editor/tool-slots";

const ctx = (patch: Partial<SlotContext> = {}): SlotContext => ({
  selectionKind: null,
  hasNation: true,
  canLabel: false,
  isPhone: false,
  isCountryEditor: false,
  ...patch,
});

describe("tool slots", () => {
  it("has seven slots in rail order (and hides Build in Country Editor)", () => {
    expect(TOOL_SLOTS.map((s) => s.id)).toEqual([
      "select",
      "build",
      "shape",
      "region",
      "place",
      "water",
      "measure",
    ]);
    expect(visibleSlotsFor(true).map((s) => s.id)).toEqual([
      "select",
      "shape",
      "region",
      "place",
      "water",
      "measure",
    ]);
  });

  it("gives every slot a unique shortcut that clashes with no editing key", () => {
    const keys = TOOL_SLOTS.map((s) => s.shortcut);
    expect(new Set(keys).size).toBe(keys.length);
    for (const reserved of ["Z", "Y", "A", "D", "J", "G", "H", "F", "?"]) {
      expect(keys).not.toContain(reserved);
    }
    expect(shortcutTable()).toEqual({
      V: "select",
      Q: "build",
      E: "shape",
      R: "region",
      C: "place",
      W: "water",
      U: "measure",
    });
  });

  it("maps slot variants to editor modes", () => {
    expect(editorModeFor("select", "click")).toBe("view");
    expect(editorModeFor("select", "lasso")).toBe("lasso-select");
    expect(editorModeFor("region", "draw")).toBe("add-subdivision");
    expect(editorModeFor("place", "city")).toBe("add-city");
    expect(editorModeFor("place", "place")).toBe("add-poi");
    expect(editorModeFor("place", "peak")).toBe("add-peak");
    expect(editorModeFor("water", "route")).toBe("add-route");
    expect(editorModeFor("measure", "ruler")).toBe("ruler");
    expect(editorModeFor("shape", "reshape")).toBeNull();
  });

  it("maps shape variants to border editor modes", () => {
    expect(borderModeFor("reshape")).toBe("vertex_edit");
    expect(borderModeFor("brush")).toBe("brush");
    expect(borderModeFor("city")).toBeNull();
  });

  it("finds the slot that owns an editor mode, where edit modes count as Select", () => {
    expect(slotForEditorMode("add-lake")).toBe("water");
    expect(slotForEditorMode("edit-city")).toBe("select");
    expect(slotForEditorMode("edit-subdivision")).toBe("select");
    expect(slotForEditorMode("split-subdivision")).toBe("shape");
    expect(slotForEditorMode("view")).toBe("select");
  });

  it("enables Shape only with a nation or region selected", () => {
    expect(slotEnabled("shape", ctx())).toBe(false);
    expect(slotEnabled("shape", ctx({ selectionKind: "other" }))).toBe(false);
    expect(slotEnabled("shape", ctx({ selectionKind: "nation" }))).toBe(true);
    expect(slotEnabled("shape", ctx({ selectionKind: "region" }))).toBe(true);
  });

  it("keeps phones to small edits", () => {
    const phone = ctx({ isPhone: true, selectionKind: "nation" });
    expect(slotEnabled("shape", phone)).toBe(false);
    expect(slotEnabled("region", phone)).toBe(false);
    expect(slotEnabled("water", phone)).toBe(false);
    expect(slotEnabled("select", phone)).toBe(true);
    expect(slotEnabled("place", phone)).toBe(true);
  });

  it("finds the variant behind an editor or border mode", () => {
    expect(variantForEditorMode("add-peak")).toBe("peak");
    expect(variantForEditorMode("lasso-select")).toBe("lasso");
    expect(variantForEditorMode("edit-city")).toBeNull();
    expect(variantForBorderMode("vertex_edit")).toBe("reshape");
    expect(variantForBorderMode("select")).toBeNull();
  });

  it("needs a nation for the tools that add to one", () => {
    const noNation = ctx({ hasNation: false });
    expect(slotEnabled("region", noNation)).toBe(false);
    expect(slotEnabled("place", noNation)).toBe(false);
    expect(slotEnabled("water", noNation)).toBe(false);
    expect(slotEnabled("select", noNation)).toBe(true);
    expect(slotEnabled("measure", noNation)).toBe(true);
  });

  it("offers regions only the shape tools that work on them", () => {
    expect(variantsFor("shape", "region").map((v) => v.id)).toEqual(["reshape", "split"]);
    expect(variantsFor("shape", "nation").map((v) => v.id)).toEqual(["reshape", "split", "merge", "brush", "trace"]);
    expect(variantsFor("place", null).map((v) => v.id)).toEqual(["city", "place", "peak", "label"]);
  });

  it("lets realm map editors place labels before any nation is picked", () => {
    const realmLevel = ctx({ hasNation: false, canLabel: true });
    expect(slotEnabled("place", realmLevel)).toBe(true);
    expect(slotEnabled("region", realmLevel)).toBe(false);
    expect(variantsFor("place", null, false).map((v) => v.id)).toEqual(["label"]);
    expect(editorModeFor("place", "label")).toBeNull();
  });

  it("lets a player reshape only their own nation's outline, and only with Reshape", () => {
    expect(slotEnabled("shape", ctx({ selectionKind: "nation", isCountryEditor: true }))).toBe(true);
    expect(variantsFor("shape", "nation", true, true).map((v) => v.id)).toEqual(["reshape"]);
    expect(variantsFor("shape", "nation", true, false).map((v) => v.id)).toEqual(["reshape", "split", "merge", "brush", "trace"]);
  });

  it("gives variants direct shortcuts that clash with no slot or editing key", () => {
    const variantKeys = TOOL_SLOTS.flatMap((s) => s.variants.flatMap((v) => (v.shortcut ? [v.shortcut] : [])));
    const slotKeys = TOOL_SLOTS.map((s) => s.shortcut);
    const all = [...slotKeys, ...variantKeys];
    expect(new Set(all).size).toBe(all.length);
    for (const reserved of ["Z", "Y", "A", "D", "J", "G", "H", "F", "?"]) {
      expect(all).not.toContain(reserved);
    }
    expect(variantKeys.sort()).toEqual(["B", "I", "K", "L", "M", "N", "O", "P", "S", "T", "X"]);
  });

  it("gates Build, Transform, and realm-level Water on World Mode powers", () => {
    const worldEditor = ctx({
      hasNation: false,
      selectionKind: null,
      canBuild: true,
      canEditCoastline: false,
      canRealmWater: true,
    });
    expect(slotEnabled("build", worldEditor)).toBe(true);
    expect(slotEnabled("shape", worldEditor)).toBe(true);
    expect(slotEnabled("water", worldEditor)).toBe(true);
    expect(variantsFor("shape", null, false, false, true, true).map((v) => v.id)).toEqual(["transform"]);
    expect(variantsFor("shape", "nation", true, false, true, true).map((v) => v.id)).toContain("transform");
    expect(variantDisabledReason("nation", worldEditor)).toBeUndefined();
    expect(variantDisabledReason("continent", worldEditor)).toMatch(/Coastline & Terrain/);
    expect(variantDisabledReason("coastline", worldEditor)).toMatch(/Coastline & Terrain/);
    expect(variantDisabledReason("terrain", worldEditor)).toMatch(/Coastline & Terrain/);
    expect(slotEnabled("build", ctx({ isCountryEditor: true, canBuild: true }))).toBe(false);
  });

  it("maps each variant shortcut to its slot and variant", () => {
    const table = variantShortcutTable();
    expect(table.L).toEqual({ slot: "select", variant: "lasso" });
    expect(table.X).toEqual({ slot: "shape", variant: "split" });
    expect(table.O).toEqual({ slot: "water", variant: "route" });
    expect(table.K).toEqual({ slot: "place", variant: "peak" });
    expect(Object.keys(table)).not.toContain("V");
  });
});
