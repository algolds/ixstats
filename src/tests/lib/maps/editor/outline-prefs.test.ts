import {
  readFolded,
  readOutlineCollapsed,
  writeFolded,
  writeOutlineCollapsed,
} from "~/lib/maps/editor/outline-prefs";

beforeEach(() => window.localStorage.clear());

describe("outline prefs", () => {
  it("remembers folded section ids", () => {
    expect(readFolded()).toEqual(new Set());
    writeFolded(new Set(["nations", "layers"]));
    expect(readFolded()).toEqual(new Set(["nations", "layers"]));
  });

  it("reads corrupt or non-list folded data as nothing folded", () => {
    window.localStorage.setItem("ixeditor-outline-folded", "{not json");
    expect(readFolded()).toEqual(new Set());
    window.localStorage.setItem("ixeditor-outline-folded", JSON.stringify({ a: 1 }));
    expect(readFolded()).toEqual(new Set());
  });

  it("remembers whether the whole outline is collapsed", () => {
    expect(readOutlineCollapsed()).toBe(false);
    writeOutlineCollapsed(true);
    expect(readOutlineCollapsed()).toBe(true);
    writeOutlineCollapsed(false);
    expect(readOutlineCollapsed()).toBe(false);
  });

  it("does not throw when localStorage throws", () => {
    const spy = jest.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    const setSpy = jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(readFolded()).toEqual(new Set());
    expect(readOutlineCollapsed()).toBe(false);
    expect(() => writeFolded(new Set(["x"]))).not.toThrow();
    expect(() => writeOutlineCollapsed(true)).not.toThrow();
    spy.mockRestore();
    setSpy.mockRestore();
  });
});
