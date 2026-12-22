"use client";

import type { CSSProperties } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Refresh as RefreshCw } from "iconoir-react";
import { Button } from "~/components/ui/button";
import { useNotify } from "~/hooks/useNotify";
import { withBasePath } from "~/lib/base-path";
import { cn } from "~/lib/utils/cn";

const STYLE_STORE_URL = "/api/maps/style-store";
/**
 * Maputnik keeps the style being edited in this browser's storage, under its id, and opens the latest one. The frame
 * puts the live style there and Save reads it back. (Its `?style=` parameter asks for a confirmation that the
 * sandboxed frame can't show, so it never loads.)
 */
const DRAFT_ID = "ixstates-map";
const DRAFT_KEY = `maputnik:style:${DRAFT_ID}`;
const LATEST_KEY = "maputnik:latest_style";

/** Calls the style store; a refusal is thrown with the server's reason. */
async function callStyleStore(init?: RequestInit) {
  const response = await fetch(withBasePath(STYLE_STORE_URL), { cache: "no-store", ...init });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error ?? "The map style store did not answer");
  return body;
}

async function openLiveStyle(): Promise<true> {
  const style = await callStyleStore();
  // Maputnik reads the glyphs address with `new URL`, which needs a whole one
  const glyphs = style.glyphs.startsWith("/") ? location.origin + style.glyphs : style.glyphs;
  localStorage.setItem(DRAFT_KEY, JSON.stringify({ ...style, glyphs, id: DRAFT_ID }));
  localStorage.setItem(LATEST_KEY, DRAFT_ID);
  return true;
}

interface StyleEditorFrameProps {
  /** A fixed height (a number is pixels); without it the frame fills its parent */
  height?: number | string;
  className?: string;
}

/** The map style editor: save, restore and reload above the Maputnik frame, which edits the maps' style. */
export function StyleEditorFrame({ height, className }: StyleEditorFrameProps) {
  const notify = useNotify();
  const live = useQuery({
    queryKey: ["map-style-editor"],
    queryFn: openLiveStyle,
    // Fetched again only on purpose: a new copy replaces what is being edited
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  });
  const save = useMutation({
    mutationFn: () => callStyleStore({ method: "PUT", body: localStorage.getItem(DRAFT_KEY) }),
    onSuccess: () => notify.success("Map style saved", "Maps use it the next time they load."),
    onError: (error) => notify.error("The map style was not saved", error.message),
  });
  const restore = useMutation({
    mutationFn: () => callStyleStore({ method: "DELETE" }),
    onSuccess: () => {
      notify.success("Built-in map style restored");
      void live.refetch();
    },
    onError: (error) => notify.error("The map style was not restored", error.message),
  });
  const busy = !live.isSuccess || live.isFetching || save.isPending || restore.isPending;
  const style: CSSProperties | undefined = height === undefined ? undefined : { height };

  return (
    <div
      style={style}
      className={cn("bg-surface flex min-h-0 flex-col overflow-hidden", className)}
    >
      <div className="border-separator bg-surface flex min-h-12 shrink-0 flex-wrap items-center justify-end gap-2 border-b px-4 py-2">
        <p className="text-footnote text-label-secondary mr-auto">
          Save puts colours, opacity, sizes and zoom ranges on every map. The map&apos;s own
          switches decide which layers show, and added or removed layers are not saved.
        </p>
        <Button
          variant="ghost"
          size="icon"
          onClick={() => void live.refetch()}
          disabled={live.isFetching}
          title="Reload the saved style"
          aria-label="Reload the saved style"
        >
          <RefreshCw className="h-4 w-4" />
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => {
            if (confirm("Put every map back on the built-in style?")) restore.mutate();
          }}
        >
          Restore built-in
        </Button>
        <Button size="sm" disabled={busy} onClick={() => save.mutate()}>
          Save to maps
        </Button>
      </div>
      <div className="bg-surface relative w-full flex-1">
        {live.isSuccess ? (
          /* oxlint-disable-next-line -- Maputnik needs scripts + same-origin for its storage and our API; trusted same-origin iframe */
          <iframe
            key={live.dataUpdatedAt}
            src={withBasePath("/admin/maputnik/index.html")}
            sandbox="allow-scripts allow-same-origin"
            className="bg-surface absolute inset-0 h-full w-full border-none"
            title="Maputnik visual style editor"
          />
        ) : (
          <p className="text-body text-label-secondary p-4">
            {live.error
              ? `The map style could not be loaded: ${live.error.message}`
              : "Loading the map style…"}
          </p>
        )}
      </div>
    </div>
  );
}
