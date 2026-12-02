import { asChangeGroup, currentChangeGroup } from "~/lib/maps/editor/change-group";

test("one id for the whole action, nested actions join it, cleared after (even on failure)", async () => {
  let outer: string | null = null;
  let inner: string | null = null;
  await asChangeGroup(async () => {
    outer = currentChangeGroup();
    await asChangeGroup(async () => {
      inner = currentChangeGroup();
    });
  });
  expect(outer).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
  expect(inner).toBe(outer);
  expect(currentChangeGroup()).toBeNull();
  await expect(asChangeGroup(() => Promise.reject(new Error("x")))).rejects.toThrow("x");
  expect(currentChangeGroup()).toBeNull();
});
