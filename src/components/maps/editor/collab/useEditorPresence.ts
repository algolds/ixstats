"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { EditorPresenceEntry, MapPresenceEvent } from "~/lib/maps/map-update-bus";
import { parseMapSyncEvent } from "~/lib/maps/live-sync";
import { api } from "~/trpc/react";

const HEARTBEAT_INTERVAL_MS = 15_000;
const SSE_ENDPOINT = "/api/sse/map-updates";

interface UseEditorPresenceOptions {
  realm: string | undefined;
  featureId: string | null;
  countryId: string | null;
  nationName: string | null;
  reshaping: boolean;
  enabled?: boolean;
}

/**
 * Keeps live co-editor presence & soft-locks synchronized over the existing `/api/sse/map-updates`
 * SSE stream, with 15s heartbeats and immediate cleanup on unmount.
 */
export function useEditorPresence({
  realm,
  featureId,
  countryId,
  nationName,
  reshaping,
  enabled = true,
}: UseEditorPresenceOptions) {
  const utils = api.useUtils();
  const [liveEditors, setLiveEditors] = useState<EditorPresenceEntry[] | null>(null);
  const realmIdRef = useRef<string | null>(null);
  const selfUserIdRef = useRef<string | null>(null);

  const { data: initial } = api.geoEditor.listEditorPresence.useQuery(
    { realm },
    { enabled, staleTime: 10_000 }
  );

  const heartbeat = api.geoEditor.editorPresenceHeartbeat.useMutation({
    onSuccess: (res) => {
      realmIdRef.current = res.realmId;
      selfUserIdRef.current = res.selfUserId;
      setLiveEditors(res.editors);
    },
  });

  const leave = api.geoEditor.editorPresenceLeave.useMutation();
  const heartbeatRef = useRef(heartbeat.mutate);
  const leaveRef = useRef(leave.mutate);

  useEffect(() => {
    heartbeatRef.current = heartbeat.mutate;
    leaveRef.current = leave.mutate;
  }, [heartbeat.mutate, leave.mutate]);

  useEffect(() => {
    if (initial) {
      realmIdRef.current = initial.realmId;
      selfUserIdRef.current = initial.selfUserId;
    }
  }, [initial]);

  // Immediate heartbeat on selection/reshape change + periodic 15s refresh
  useEffect(() => {
    if (!enabled) return;
    const send = () => {
      heartbeatRef.current({
        realm,
        featureId,
        countryId,
        nationName,
        reshaping,
      });
    };
    send();
    const timer = setInterval(send, HEARTBEAT_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [enabled, realm, featureId, countryId, nationName, reshaping]);

  // Leave cleanly on unmount or realm switch
  useEffect(() => {
    if (!enabled) return;
    return () => {
      leaveRef.current({ realm });
    };
  }, [enabled, realm]);

  // Subscribe to live `editor_presence` & `mapNotes` events on the existing SSE stream
  useEffect(() => {
    if (!enabled || typeof EventSource === "undefined") return;
    const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";
    let es: EventSource | null = null;
    try {
      es = new EventSource(`${basePath}${SSE_ENDPOINT}`);
      es.addEventListener("editor_presence", (msg) => {
        try {
          const parsed = JSON.parse((msg as MessageEvent<string>).data) as MapPresenceEvent;
          if (!parsed || parsed.type !== "editor_presence") return;
          if (realmIdRef.current && parsed.realmId !== realmIdRef.current) return;
          const selfId = selfUserIdRef.current;
          setLiveEditors(
            selfId ? parsed.editors.filter((e) => e.userId !== selfId) : parsed.editors
          );
        } catch {
          /* ignore malformed event */
        }
      });
      es.addEventListener("map_data_changed", (msg) => {
        const parsed = parseMapSyncEvent((msg as MessageEvent<string>).data);
        if (parsed.changeType === "mapNotes") {
          void utils.geoEditor.listMapNotes.invalidate();
        }
      });
    } catch {
      /* EventSource unavailable */
    }
    return () => {
      es?.close();
    };
  }, [enabled, utils]);

  const coEditors = useMemo(
    () => liveEditors ?? initial?.editors ?? [],
    [liveEditors, initial?.editors]
  );

  const activeReshapers = useMemo(
    () => coEditors.filter((e) => e.reshaping),
    [coEditors]
  );

  const reshapeLockFor = (targetFeatureId: string | null, targetCountryId: string | null) =>
    activeReshapers.find(
      (e) =>
        (targetFeatureId && e.featureId === targetFeatureId) ||
        (targetCountryId && e.countryId === targetCountryId)
    ) ?? null;

  return { coEditors, activeReshapers, reshapeLockFor };
}
