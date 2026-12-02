import { TRPCError } from "@trpc/server";
import { assertRealmEdit } from "~/server/modules/maps/edit-requests";

describe("realm admins review their own realm's requests", () => {
  it("lets a request from the admin's realm through", () => {
    expect(() => assertRealmEdit({ realmId: "r1" }, "r1")).not.toThrow();
  });

  it("refuses a request from another realm", () => {
    expect(() => assertRealmEdit({ realmId: "r2" }, "r1")).toThrow(TRPCError);
  });

  it("leaves requests filed before realms to site admins", () => {
    expect(() => assertRealmEdit({ realmId: null }, "r1")).toThrow(/site admins/);
  });
});
