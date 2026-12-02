/**
 * Where the realm map's editors open from. Client-safe.
 *
 * - One address for a realm's map editor: `/maps?realm=<slug>&edit` (the `edit` flag has no value). The legacy
 *   `editor=labels` value still opens it.
 * - One address for generating a realm's world: `/maps?realm=<slug>&generate`, a guided page over the live map.
 *   The legacy `editor=world` value opens that page too.
 */
import { wantsRealmLabelsEditor } from "./realm-labels";

const WORLD_EDITOR = "world";
const GENERATE_FLAG = "generate";
const EDIT_FLAG = "edit";
const EDITOR_PARAM = "editor";

type Params = Pick<URLSearchParams, "get" | "has"> | null;

/** The one address of a realm's map editor. */
export const realmMapEditorHref = (realmSlug: string) =>
  `/maps?realm=${encodeURIComponent(realmSlug)}&${EDIT_FLAG}`;

/** A link to generate or regenerate a realm's world on its map. */
export const realmWorldEditorHref = (realmSlug: string) =>
  `/maps?realm=${encodeURIComponent(realmSlug)}&${GENERATE_FLAG}`;

/** Whether the map's address asks for the world generator (the `generate` flag, or the legacy `editor=world`). */
export const wantsRealmWorldEditor = (params: Params) =>
  params?.has(GENERATE_FLAG) === true || params?.get(EDITOR_PARAM) === WORLD_EDITOR;

/** Whether the map's address asks for the map editor to open (the `edit` flag, or the legacy `editor=labels`). */
export const wantsRealmMapEditor = (params: Params) =>
  params?.has(EDIT_FLAG) === true || wantsRealmLabelsEditor(params);

const isEditorFlag = (part: string) => /^(edit|editor|generate)(=|$)/.test(part);

/**
 * The map's query string (no leading `?`) with the editor flags set: `edit` added when `open`, and every editor
 * flag (and the generate flag) removed when closed. Other params keep their order.
 */
export const mapQueryWithEditor = (search: string, open: boolean): string => {
  const kept = search
    .replace(/^\?/, "")
    .split("&")
    .filter((part) => part !== "" && !isEditorFlag(part));
  return (open ? [...kept, EDIT_FLAG] : kept).join("&");
};

/** The map's query string (no leading `?`) without the world generator's flags (`generate`, `editor=world`). */
export const mapQueryWithoutWorldGenerator = (search: string): string =>
  search
    .replace(/^\?/, "")
    .split("&")
    .filter((part) => part !== "" && !/^(generate|editor=world)(=|$)/.test(part))
    .join("&");

/** A section of a realm's Manage page. */
export const realmManageHref = (realmSlug: string, section: "map-import" | "claims") =>
  `/r/${encodeURIComponent(realmSlug)}/manage#${section}`;
