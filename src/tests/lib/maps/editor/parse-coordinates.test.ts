import { parseCoordinates } from "~/lib/maps/editor/parse-coordinates";

test("latitude first, comma or space, in range only", () => {
  expect(parseCoordinates("41.9, 12.5")).toEqual([12.5, 41.9]);
  expect(parseCoordinates(" -33 151.2 ")).toEqual([151.2, -33]);
  expect(parseCoordinates("91, 0")).toBeNull();
  expect(parseCoordinates("Caphiria")).toBeNull();
  expect(parseCoordinates("12")).toBeNull();
});
