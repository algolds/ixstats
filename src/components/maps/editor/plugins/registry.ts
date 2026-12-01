import type { MapEditorPlugin } from "./types";
import { RulerGuidesPlugin } from "./RulerGuidesPlugin";

const PLUGINS: MapEditorPlugin[] = [RulerGuidesPlugin];

export function getPlugins(): MapEditorPlugin[] {
  return PLUGINS;
}
