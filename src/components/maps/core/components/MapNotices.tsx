"use client";

import { WarningTriangle } from "iconoir-react";
import { Button } from "~/components/ui/button";
import { FacetMaterial } from "~/components/ui/facet";

export function MapLoadError({ className, onRetry }: { className: string; onRetry: () => void }) {
  return (
    <div
      role="alert"
      className={`bg-surface absolute inset-0 flex items-center justify-center p-6 ${className}`}
    >
      <div className="max-w-sm space-y-3 text-center">
        <WarningTriangle className="text-destructive mx-auto h-6 w-6" aria-hidden />
        <p className="text-label text-title-3">Could not load the map</p>
        <p className="text-label-secondary text-body">Check your connection.</p>
        <Button type="button" onClick={onRetry}>
          Try again
        </Button>
      </div>
    </div>
  );
}

export function MapFailureOverlay({
  webglError,
  onKeepWaiting,
}: {
  webglError: boolean;
  onKeepWaiting: () => void;
}) {
  return (
    <div
      role="alert"
      className="bg-map-ocean z-chrome absolute inset-0 flex items-center justify-center p-6 text-center"
    >
      <FacetMaterial layer="overlay" className="rounded-card max-w-md space-y-6 p-8">
        <WarningTriangle className="text-destructive mx-auto h-8 w-8" aria-hidden />
        <div className="space-y-2">
          <h3 className="text-label text-title-2">
            {webglError ? "The map needs WebGL" : "The map is slow to load"}
          </h3>
          {webglError && (
            <p className="text-label-secondary text-body">
              Turn on hardware acceleration in your browser, then reload.
            </p>
          )}
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          {!webglError && (
            <Button
              type="button"
              variant="outline"
              size="lg"
              onClick={onKeepWaiting}
              className="w-full sm:flex-1"
            >
              Keep waiting
            </Button>
          )}
          <Button
            type="button"
            size="lg"
            onClick={() => window.location.reload()}
            className="bg-tint text-on-tint hover:bg-tint-hover w-full sm:flex-1"
          >
            Reload
          </Button>
        </div>
      </FacetMaterial>
    </div>
  );
}
