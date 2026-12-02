/**
 * Who may review a map edit request: site admins review any; a realm's map editors (founder, officers with the Map
 * power) review only their own realm's. Requests filed before realms existed have no realm and stay with site admins.
 */
import { TRPCError } from "@trpc/server";

export function assertRealmEdit(edit: { realmId: string | null }, realmId: string): void {
  if (!edit.realmId) {
    throw new TRPCError({ code: "FORBIDDEN", message: "This request predates realms; site admins review it" });
  }
  if (edit.realmId !== realmId) {
    throw new TRPCError({ code: "FORBIDDEN", message: "This request belongs to another realm" });
  }
}
