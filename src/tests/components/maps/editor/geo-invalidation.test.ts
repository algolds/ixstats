import { invalidateMapViews } from "~/components/maps/editor/hooks/state/geo-invalidation";

type Utils = Parameters<typeof invalidateMapViews>[0];

function makeUtils() {
  const fns = {
    list: jest.fn(),
    version: jest.fn(),
    markers: jest.fn(),
    detail: jest.fn(),
  };
  const utils = {
    geoCore: {
      listCountries: { invalidate: fns.list },
      getMapBundleMarkers: { invalidate: fns.markers },
      getMapBundleDetail: { invalidate: fns.detail },
    },
    realms: { map: { version: { invalidate: fns.version } } },
  } as unknown as Utils;
  return { utils, fns };
}

describe("invalidateMapViews", () => {
  it("refetches the version and only marks markers and detail stale", () => {
    const { utils, fns } = makeUtils();
    invalidateMapViews(utils);
    expect(fns.version).toHaveBeenCalledWith();
    expect(fns.markers).toHaveBeenCalledWith(undefined, { refetchType: "none" });
    expect(fns.detail).toHaveBeenCalledWith(undefined, { refetchType: "none" });
  });

  it("invalidates the country list only with list: true", () => {
    const first = makeUtils();
    invalidateMapViews(first.utils);
    expect(first.fns.list).not.toHaveBeenCalled();
    const second = makeUtils();
    invalidateMapViews(second.utils, { list: true });
    expect(second.fns.list).toHaveBeenCalledTimes(1);
  });
});
