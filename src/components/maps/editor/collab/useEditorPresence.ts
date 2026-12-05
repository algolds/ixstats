"use client";

import { useEffect, useRef } from "react";
import type { MapPresenceEvent } from "~/lib/maps/map-update-bus";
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
  if (channel && channel.es.readyState === EventSource.CLOSED) {
    channel.es.close();
    sharedChannels.delete(url);
    channel = undefined;
  }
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

  // The roster lives in the query cache, keyed by realm: heartbeats and SSE events write into it, so a realm change
  // starts from that realm's own entry instead of the last realm's list.
  const { data: presence } = api.geoEditor.listEditorPresence.useQuery(
    { realm },
    { enabled, staleTime: 10_000 }
  );

  const heartbeat = api.geoEditor.editorPresenceHeartbeat.useMutation({
    onSuccess: (res, variables) => {
      utils.geoEditor.listEditorPresence.setData({ realm: variables.realm }, res);
    },
  });

  const leave = api.geoEditor.editorPresenceLeave.useMutation();
  const heartbeatRef = useRef(heartbeat.mutate);
  const leaveRef = useRef(leave.mutate);

  useEffect(() => {
    heartbeatRef.current = heartbeat.mutate;
    leaveRef.current = leave.mutate;
  }, [heartbeat.mutate, leave.mutate]);

  // Immediate heartbeat on selection/reshape change + periodic 15s refresh (paused while tab is hidden)
  useEffect(() => {
    if (!enabled) return;
    const send = () => {
      if (typeof document !== "undefined" && document.hidden) return;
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
    const onVisibilityChange = () => {
      if (!document.hidden) send();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [enabled, realm, featureId, countryId, nationName, reshaping]);

  // Leave cleanly on unmount, realm switch, or tab close/navigation
  useEffect(() => {
    if (!enabled) return;
    let left = false;
    const sendLeave = () => {
      if (left) return;
      left = true;
      leaveRef.current({ realm });
    };
    window.addEventListener("pagehide", sendLeave);
    return () => {
      window.removeEventListener("pagehide", sendLeave);
      sendLeave();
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
          utils.geoEditor.listEditorPresence.setData({ realm }, (prev) => {
            if (!prev || parsed.realmId !== prev.realmId) return prev;
            return { ...prev, editors: parsed.editors.filter((e) => e.userId !== prev.selfUserId) };
          });
        },
        () => {
          void utils.geoEditor.listMapNotes.invalidate();
        }
      );
    } catch {
      return undefined;
    }
  }, [enabled, realm, utils]);

  const coEditors = presence?.editors ?? [];
  const activeReshapers = coEditors.filter((e) => e.reshaping);

  const reshapeLockFor = (targetFeatureId: string | null, targetCountryId: string | null) =>
    activeReshapers.find(
      (e) =>
        (targetFeatureId && e.featureId === targetFeatureId) ||
        (targetCountryId && e.countryId === targetCountryId)
    ) ?? null;

  return { coEditors, activeReshapers, reshapeLockFor };
}
