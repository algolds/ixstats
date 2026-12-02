/**
 * Where the world editor opens from. Client-safe.
 *
 * - One address for a realm's map editor: `/maps?realm=<slug>&edit` (the `edit` flag has no value). The legacy
 *   `editor=labels` and `editor=world` values still open it.
 * - The World tab of the editor is reached from that same map (`realmWorldEditorHref`, kept for another task).
 */
import { wantsRealmLabelsEditor } from "./realm-labels";

const WORLD_EDITOR = "world";
const EDIT_FLAG = "edit";
const EDITOR_PARAM = "editor";

type Params = Pick<URLSearchParams, "get" | "has"> | null;

/** The one address of a realm's map editor. */
export const realmMapEditorHref = (realmSlug: string) =>
  `/maps?realm=${encodeURIComponent(realmSlug)}&${EDIT_FLAG}`;

/** A link to generate or regenerate a realm's world on its map. */
export const realmWorldEditorHref = (realmSlug: string) =>
  `/maps?realm=${encodeURIComponent(realmSlug)}&editor=${WORLD_EDITOR}`;

/** Whether the map's address asks for the World tab. */
export const wantsRealmWorldEditor = (params: Params) => params?.get(EDITOR_PARAM) === WORLD_EDITOR;

/** Whether the map's address asks for the world editor to open at all (the `edit` flag, or a legacy `editor` value). */
export const wantsRealmMapEditor = (params: Params) =>
  params?.has(EDIT_FLAG) === true || wantsRealmLabelsEditor(params) || wantsRealmWorldEditor(params);

const isEditorFlag = (part: string) => /^(edit|editor)(=|$)/.test(part);

/**
 * The map's query string (no leading `?`) with the editor flags set: `edit` added when `open`, and every editor
 * flag removed when closed. Other params keep their order.
 */
export const mapQueryWithEditor = (search: string, open: boolean): string => {
  const kept = search
    .replace(/^\?/, "")
    .split("&")
    .filter((part) => part !== "" && !isEditorFlag(part));
  return (open ? [...kept, EDIT_FLAG] : kept).join("&");
};

/** A section of a realm's Manage page. */
export const realmManageHref = (realmSlug: string, section: "map-import" | "claims") =>
  `/r/${encodeURIComponent(realmSlug)}/manage#${section}`;
