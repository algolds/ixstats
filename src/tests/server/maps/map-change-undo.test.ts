import { combineUnit, undoTargets, type LogRow } from "~/server/modules/maps/map-change-undo";

const row = (id: string, at: number, kind = "city", extra: Partial<LogRow> = {}): LogRow => ({
  id,
  userId: "u1",
  kind,
  groupId: null,
  revertOf: null,
  createdAt: new Date(at),
  revertedAt: null,
  ...extra,
});
// newest first, as the server reads them
const newestFirst = (...rows: LogRow[]) => [...rows].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

describe("undo and redo targets", () => {
  it("undoes your newest live edit and has nothing to redo", () => {
    const t = undoTargets(newestFirst(row("e1", 1), row("e2", 2)));
    expect(t.undo?.id).toBe("e2");
    expect(t.redo).toBeNull();
  });

  it("after an undo, undoes the next edit and offers to redo the undone one", () => {
    const t = undoTargets(newestFirst(row("e1", 1), row("e2", 2, "city", { revertedAt: new Date(3) }), row("r2", 3, "revert", { revertOf: "e2" })));
    expect(t.undo?.id).toBe("e1");
    expect(t.redo?.id).toBe("r2");
  });

  it("forgets redo once you save something new", () => {
    const t = undoTargets(
      newestFirst(row("e2", 2, "city", { revertedAt: new Date(3) }), row("r2", 3, "revert", { revertOf: "e2" }), row("e3", 4))
    );
    expect(t.undo?.id).toBe("e3");
    expect(t.redo).toBeNull();
  });

  it("after a redo, the redone edit is live again and the redo entry is never a target", () => {
    const t = undoTargets(
      newestFirst(
        row("e2", 2),
        row("r2", 3, "revert", { revertOf: "e2", revertedAt: new Date(4) }),
        row("rr2", 4, "redo", { revertOf: "r2" })
      )
    );
    expect(t.undo?.id).toBe("e2");
    expect(t.redo).toBeNull();
  });
});

describe("combining a group into one step", () => {
  it("takes each row's earliest before and newest after", () => {
    const unit = combineUnit([
      { createdAt: new Date(1), features: [{ table: "City", id: "c1" }], before: { "City:c1": { n: 0 } }, after: { "City:c1": { n: 1 } } },
      {
        createdAt: new Date(2),
        features: [{ table: "City", id: "c1" }, { table: "City", id: "c2" }],
        before: { "City:c1": { n: 1 }, "City:c2": null },
        after: { "City:c1": { n: 2 }, "City:c2": { n: 9 } },
      },
    ]);
    expect(unit.before).toEqual({ "City:c1": { n: 0 }, "City:c2": null });
    expect(unit.after).toEqual({ "City:c1": { n: 2 }, "City:c2": { n: 9 } });
    expect(unit.features).toEqual([{ table: "City", id: "c1" }, { table: "City", id: "c2" }]);
  });
});
