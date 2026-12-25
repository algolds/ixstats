import { useEffect, useEffectEvent, useRef, useState, type RefObject } from "react";
import { useSearchParams, type useRouter } from "next/navigation";
import type { useMapPinInfo } from "~/hooks/useMapPinInfo";
import type { ProjectionMode } from "~/lib/maps/map-config";
import {
  mapQueryWithEditor,
  mapQueryWithoutWorldGenerator,
  wantsRealmMapEditor,
  wantsRealmWorldEditor,
} from "~/lib/maps/realm-world-editor";
import type { IxWorldMapRef } from "../IxWorldMap";
import type { useMapState } from "./useMapState";

/** What the open world editor tells the map under it: the nation picked and whether its clicks select or draw. */
interface WorldEditorUi {
  selectedCountryId: string | null;
  interactionMode: "select" | "drawing";
}

interface UseWorldEditorSessionProps {
  state: ReturnType<typeof useMapState>;
  pin: ReturnType<typeof useMapPinInfo>;
  mapRef: RefObject<IxWorldMapRef | null>;
  mayEditRealmMap: boolean;
  router: ReturnType<typeof useRouter>;
  pathname: string;
}

/** Opens and closes the world editor over the live map, from a button or a link, and keeps the address in step. */
export function useWorldEditorSession({
  state,
  pin,
  mapRef,
  mayEditRealmMap,
  router,
  pathname,
}: UseWorldEditorSessionProps) {
  const [worldEditorUi, setWorldEditorUi] = useState<WorldEditorUi>({
    selectedCountryId: null,
    interactionMode: "select",
  });
  const { setProjectionMode } = state;

  // `?edit` (or the legacy `?editor=labels` / `?editor=world`, from links): open the world editor once the map is up.
  const searchParams = useSearchParams();
  const openEditorFromLink = wantsRealmMapEditor(searchParams);
  // `?generate` (or the legacy `?editor=world`): the Generate world page runs over the live map instead
  const generatingWorld = wantsRealmWorldEditor(searchParams);
  const openedEditor = useRef(false);
  const { mapEngineReady, setIsWorldEditing } = state;
  // The world editor opens flat; closing it gives the map back the projection it had.
  const projectionBeforeEditor = useRef<ProjectionMode | null>(null);
  const openWorldEditorState = () => {
    pin.deactivatePinTool();
    state.setIsMeasuring(false);
    if (projectionBeforeEditor.current === null) {
      projectionBeforeEditor.current = state.projectionMode;
    }
    setProjectionMode("mercator");
    const map = mapRef.current?.getMap();
    if (map && (map.getPitch() > 0 || map.getBearing() !== 0)) {
      map.jumpTo({ pitch: 0, bearing: 0 });
    }
    state.handleOpenWorldEditor();
  };
  const openEditorFromLinkEvent = useEffectEvent(() => {
    openWorldEditorState();
  });
  useEffect(() => {
    if (!openEditorFromLink) {
      openedEditor.current = false;
      return;
    }
    if (openedEditor.current || !mayEditRealmMap || !mapEngineReady) return;
    openedEditor.current = true;
    openEditorFromLinkEvent();
  }, [openEditorFromLink, mayEditRealmMap, mapEngineReady]);

  // The address carries `edit` while the world editor is open, so it can be shared and reloaded.
  const setEditorAddress = (open: boolean) => {
    const query = mapQueryWithEditor(searchParams.toString(), open);
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };
  const openWorldEditor = () => {
    openedEditor.current = true;
    openWorldEditorState();
    setEditorAddress(true);
  };
  const closeWorldEditor = () => {
    setIsWorldEditing(false);
    setProjectionMode(projectionBeforeEditor.current ?? "dynamic");
    projectionBeforeEditor.current = null;
    setWorldEditorUi({ selectedCountryId: null, interactionMode: "select" });
    setEditorAddress(false);
  };
  const exitWorldGenerator = () => {
    const query = mapQueryWithoutWorldGenerator(searchParams.toString());
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };

  const handleWorldEditorUiChange = (next: WorldEditorUi) => {
    setWorldEditorUi((prev) =>
      prev.selectedCountryId === next.selectedCountryId &&
      prev.interactionMode === next.interactionMode
        ? prev
        : next
    );
  };

  return {
    generatingWorld,
    openWorldEditor,
    closeWorldEditor,
    exitWorldGenerator,
    worldEditorUi,
    handleWorldEditorUiChange,
  };
}
