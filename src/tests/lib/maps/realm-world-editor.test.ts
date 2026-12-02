import { realmLabelsEditorHref } from "~/lib/maps/realm-labels";
import {
  mapQueryWithEditor,
  realmMapEditorHref,
  wantsRealmMapEditor,
} from "~/lib/maps/realm-world-editor";

describe("realm map editor address", () => {
  it("builds the one address for a realm's map editor", () => {
    expect(realmMapEditorHref("ost rava")).toBe("/maps?realm=ost%20rava&edit");
  });

  it("opens the editor for the edit flag", () => {
    expect(wantsRealmMapEditor(new URLSearchParams("realm=x&edit"))).toBe(true);
  });

  it("keeps the legacy editor values working", () => {
    expect(wantsRealmMapEditor(new URLSearchParams("realm=x&editor=labels"))).toBe(true);
    expect(wantsRealmMapEditor(new URLSearchParams("realm=x&editor=world"))).toBe(true);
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
      "realm=x&year=1900",
    );
    expect(mapQueryWithEditor("", false)).toBe("");
  });
});
