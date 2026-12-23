import { mapQueryWithCountry } from "./map-address";

describe("mapQueryWithCountry", () => {
  it("names the picked nation, replaces a name link and keeps the rest", () => {
    expect(mapQueryWithCountry("?realm=eurth&name=Caph&edit", "c1", null)).toBe(
      "realm=eurth&edit&country=c1"
    );
    expect(mapQueryWithCountry("?country=c1&layer=climate", "c2", "c1")).toBe(
      "country=c2&layer=climate"
    );
  });

  it("leaves an address that already names the nation as it is", () => {
    expect(mapQueryWithCountry("?country=c1&lat=1&lng=2", "c1", "c1")).toBe(
      "country=c1&lat=1&lng=2"
    );
  });

  it("drops the nation when it is closed", () => {
    expect(mapQueryWithCountry("?realm=eurth&country=c1", null, "c1")).toBe("realm=eurth");
    expect(mapQueryWithCountry("?name=Caph", null, "c1")).toBe("");
  });

  it("keeps a nation the address has just moved to", () => {
    expect(mapQueryWithCountry("?country=c2&realm=eurth", null, "c1")).toBe(
      "country=c2&realm=eurth"
    );
    expect(mapQueryWithCountry("?country=c2", null, null)).toBe("country=c2");
  });
});
