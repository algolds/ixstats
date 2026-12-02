"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { EditorPresenceEntry, MapPresenceEvent } from "~/lib/maps/map-update-bus";
import { api } from "~/trpc/react";

const HEARTBEAT_INTERVAL_MS = 15_000;
const COLLAB_SSE_ENDPOINT = "/api/sse/map-collab";

interface SharedCollabChannel {
  es: EventSource;
  presenceListeners: Set<(event: MapPresenceEvent) => void>;
  notesListeners: Set<() => void>;
}

const sharedChannels = new Map<string, SharedCollabChannel>();

function subscribeCollabStream(
  url: string,
  onPresence: (event: MapPresenceEvent) => void,
  onNotes: () => void
): () => void {
  let channel = sharedChannels.get(url);
  if (!channel) {
    const es = new EventSource(url);
    const presenceListeners = new Set<(event: MapPresenceEvent) => void>();
    const notesListeners = new Set<() => void>();
    es.addEventListener("editor_presence", (msg) => {
      try {
        const parsed = JSON.parse((msg as MessageEvent<string>).data) as MapPresenceEvent;
        if (!parsed || parsed.type !== "editor_presence") return;
        for (const fn of presenceListeners) fn(parsed);
      } catch {
        /* ignore malformed event */
      }
    });
    es.addEventListener("map_notes_changed", () => {
      for (const fn of notesListeners) fn();
    });
    channel = { es, presenceListeners, notesListeners };
    sharedChannels.set(url, channel);
  }

  channel.presenceListeners.add(onPresence);
  channel.notesListeners.add(onNotes);

  return () => {
    const active = sharedChannels.get(url);
    if (!active) return;
    active.presenceListeners.delete(onPresence);
    active.notesListeners.delete(onNotes);
    if (active.presenceListeners.size === 0 && active.notesListeners.size === 0) {
      active.es.close();
      sharedChannels.delete(url);
    }
  };
}

interface UseEditorPresenceOptions {
  realm: string | undefined;
  featureId: string | null;
  countryId: string | null;
  nationName: string | null;
  reshaping: boolean;
  enabled?: boolean;
}

/**
 * Keeps live co-editor presence & soft-locks synchronized over the authenticated
 * `/api/sse/map-collab` SSE stream (shared per tab/realm), with 15s heartbeats and
 * immediate cleanup on unmount.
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

  // Subscribe to live `editor_presence` & `map_notes_changed` events on the authenticated collab SSE stream
  useEffect(() => {
    if (!enabled || typeof EventSource === "undefined") return;
    const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";
    const qs = realm ? `?realm=${encodeURIComponent(realm)}` : "";
    const url = `${basePath}${COLLAB_SSE_ENDPOINT}${qs}`;
    try {
      return subscribeCollabStream(
        url,
        (parsed) => {
          if (!realmIdRef.current || parsed.realmId !== realmIdRef.current) return;
          const selfId = selfUserIdRef.current;
          setLiveEditors(
            selfId ? parsed.editors.filter((e) => e.userId !== selfId) : parsed.editors
          );
        },
        () => {
          void utils.geoEditor.listMapNotes.invalidate();
        }
      );
    } catch {
      return undefined;
    }
  }, [enabled, realm, utils]);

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
