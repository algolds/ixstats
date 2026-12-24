import { mapPixelRatio } from "~/lib/maps/pixel-ratio";

function onScreen(coarse: boolean, devicePixelRatio: number) {
  window.matchMedia = jest.fn().mockReturnValue({ matches: coarse });
  Object.defineProperty(window, "devicePixelRatio", {
    value: devicePixelRatio,
    configurable: true,
  });
}

describe("mapPixelRatio", () => {
  it.each([
    [3, 2],
    [2, 2],
    [1.5, 1.5],
  ])("a touch screen at %d× draws at %d×", (screen, drawn) => {
    onScreen(true, screen);
    expect(mapPixelRatio()).toBe(drawn);
  });

  it("leaves a mouse-driven screen to MapLibre, which follows it as it changes", () => {
    onScreen(false, 3);
    expect(mapPixelRatio()).toBeUndefined();
  });
});
