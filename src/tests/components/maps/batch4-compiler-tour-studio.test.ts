import type { Map as MapLibreMap } from "maplibre-gl";
import {
  isInternalWikiUrl,
  isSafeExternalWikiUrl,
} from "~/components/maps/shared/WikiLinkButton";
import { applySmoothProjection } from "~/components/maps/core/utils/projectionTransition";
import { OVERLAY_LIST } from "~/lib/maps/overlay-registry";

describe("Batch 4: WikiLinkButton internal vs external URL classification", () => {
  it("treats root-relative wiki paths as internal and rejects protocol-relative or unsafe schemes", () => {
    expect(isInternalWikiUrl("/wiki/Caphiria")).toBe(true);
    expect(isInternalWikiUrl("/projects/ixstates/wiki/Caphiria")).toBe(true);
    expect(isInternalWikiUrl("https://en.wikipedia.org/wiki/Earth")).toBe(false);
    expect(isInternalWikiUrl("https://iiwiki.us/wiki/Caphiria")).toBe(false);
    expect(isInternalWikiUrl("//iiwiki.us/wiki/Caphiria")).toBe(false);
    expect(isInternalWikiUrl("/\\evil.com/wiki/Phish")).toBe(false);
    expect(isSafeExternalWikiUrl("https://en.wikipedia.org/wiki/Earth")).toBe(true);
    expect(isSafeExternalWikiUrl("http://iiwiki.us/wiki/Caphiria")).toBe(true);
    expect(isSafeExternalWikiUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeExternalWikiUrl("data:text/html,<script>alert(1)</script>")).toBe(false);
  });
});

describe("Batch 4: smooth projection specification", () => {
  it("applies valid projection specs for globe, mercator, and dynamic modes", () => {
    const setProjection = jest.fn();
    const map = { setProjection } as Pick<MapLibreMap, "setProjection"> as MapLibreMap;

    applySmoothProjection(map, "globe");
    expect(setProjection).toHaveBeenLastCalledWith({ type: "globe" });

    applySmoothProjection(map, "mercator");
    expect(setProjection).toHaveBeenLastCalledWith({ type: "mercator" });

    applySmoothProjection(map, "dynamic");
    expect(setProjection).toHaveBeenLastCalledWith({
      type: ["interpolate", ["linear"], ["zoom"], 2.5, "globe", 5.5, "mercator"],
    });
  });
});

describe("Batch 4: overlay registry dead code removal", () => {
  it("has no dead dataFetcher properties left on overlay definitions", () => {
    for (const def of OVERLAY_LIST) {
      expect("dataFetcher" in def).toBe(false);
    }
  });
});
