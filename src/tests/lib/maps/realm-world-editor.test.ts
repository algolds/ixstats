import { realmLabelsEditorHref } from "~/lib/maps/realm-labels";
import {
  mapQueryWithEditor,
  mapQueryWithoutWorldGenerator,
  realmMapEditorHref,
  realmWorldEditorHref,
  wantsRealmMapEditor,
  wantsRealmWorldEditor,
} from "~/lib/maps/realm-world-editor";

describe("realm map editor address", () => {
  it("builds the one address for a realm's map editor", () => {
    expect(realmMapEditorHref("ost rava")).toBe("/maps?realm=ost%20rava&edit");
  });

  it("opens the editor for the edit flag", () => {
    expect(wantsRealmMapEditor(new URLSearchParams("realm=x&edit"))).toBe(true);
  });

  it("keeps the legacy labels value working", () => {
    expect(wantsRealmMapEditor(new URLSearchParams("realm=x&editor=labels"))).toBe(true);
  });

  it("no longer opens the map editor for the legacy world value", () => {
    expect(wantsRealmMapEditor(new URLSearchParams("realm=x&editor=world"))).toBe(false);
  });

  it("does not open the editor for the realm alone", () => {
    expect(wantsRealmMapEditor(new URLSearchParams("realm=x"))).toBe(false);
    expect(wantsRealmMapEditor(null)).toBe(false);
  });

  it("points realm labels at the map editor", () => {
    expect(realmLabelsEditorHref("x")).toBe(realmMapEditorHref("x"));
  });

  it("adds the edit flag and removes the editor flags from a query", () => {
    expect(mapQueryWithEditor("?realm=x&editor=world", true)).toBe("realm=x&edit");
    expect(mapQueryWithEditor("realm=x&edit", true)).toBe("realm=x&edit");
  });

  it("removes the edit and editor flags and keeps other params", () => {
    expect(mapQueryWithEditor("realm=x&edit&editor=labels&year=1900", false)).toBe(
      "realm=x&year=1900"
    );
    expect(mapQueryWithEditor("", false)).toBe("");
  });

  it("removes the generate flag when closing the editor", () => {
    expect(mapQueryWithEditor("realm=x&generate", false)).toBe("realm=x");
  });
});

describe("realm world generator address", () => {
  it("builds the generate address with the encoded slug", () => {
    expect(realmWorldEditorHref("ost rava")).toBe("/maps?realm=ost%20rava&generate");
  });

  it("opens the generator for the generate flag and the legacy world value", () => {
    expect(wantsRealmWorldEditor(new URLSearchParams("realm=x&generate"))).toBe(true);
    expect(wantsRealmWorldEditor(new URLSearchParams("realm=x&editor=world"))).toBe(true);
  });

  it("does not open the generator for the realm alone or the labels value", () => {
    expect(wantsRealmWorldEditor(new URLSearchParams("realm=x"))).toBe(false);
    expect(wantsRealmWorldEditor(new URLSearchParams("realm=x&editor=labels"))).toBe(false);
    expect(wantsRealmWorldEditor(null)).toBe(false);
  });

  it("removes the generate and editor flags and keeps other params", () => {
    expect(mapQueryWithoutWorldGenerator("realm=x&generate&year=1900")).toBe("realm=x&year=1900");
    expect(mapQueryWithoutWorldGenerator("?realm=x&editor=world")).toBe("realm=x");
    expect(mapQueryWithoutWorldGenerator("generate")).toBe("");
  });
});
