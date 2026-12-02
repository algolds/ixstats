export const dynamic = "force-dynamic";

/**
 * The world editor's old admin address. It now redirects to the map editor: `/maps?realm=<slug>&edit`.
 */

import { redirect } from "next/navigation";
import { realmMapEditorHref } from "~/lib/maps/realm-world-editor";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { realm } = await searchParams;
  if (typeof realm === "string" && realm !== "") redirect(realmMapEditorHref(realm));
  redirect("/maps?edit");
}
