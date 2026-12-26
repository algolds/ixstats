"use client";

import { useState, useEffect, useCallback } from "react";
import { Component as Layers, CursorPointer, MapPin, Ruler } from "iconoir-react";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "~/components/ui/dialog";
import { IXWORLD_VERSION } from "~/lib/buildVersion";

const STORAGE_KEY = "ixworld-welcome-seen";

interface MapWelcomeModalProps {
  /** Only show after the map is ready */
  isMapReady: boolean;
  /** Omitted when the map has no tour (realms other than Ixnay). */
  onStartTour?: () => void;
  isOpen?: boolean;
  onClose?: () => void;
}

const TIPS = [
  { icon: CursorPointer, text: "Click a nation to open it" },
  { icon: Layers, text: "Layers: borders, climate, relief" },
  { icon: MapPin, text: "Pin: read any spot" },
  { icon: Ruler, text: "Measure: distance and area" },
];

export function MapWelcomeModal({
  isMapReady,
  onStartTour,
  isOpen,
  onClose,
}: MapWelcomeModalProps) {
  const [show, setShow] = useState(false);

  // The parent's isOpen, when it controls the modal, wins whenever it changes, during render.
  const [syncedIsOpen, setSyncedIsOpen] = useState<boolean | undefined>(undefined);
  if (isOpen !== syncedIsOpen) {
    setSyncedIsOpen(isOpen);
    if (isOpen !== undefined) setShow(isOpen);
  }

  useEffect(() => {
    if (!isMapReady) return;
    try {
      // Re-show on new versions (user sees what's new)
      if (localStorage.getItem(STORAGE_KEY) !== IXWORLD_VERSION) {
        const timer = setTimeout(() => setShow(true), 800);
        return () => clearTimeout(timer);
      }
    } catch {
      // localStorage unavailable
    }
    return;
  }, [isMapReady]);

  const handleClose = useCallback(() => {
    setShow(false);
    onClose?.();
    try {
      localStorage.setItem(STORAGE_KEY, IXWORLD_VERSION);
    } catch {
      // storage unavailable (private mode) — preference is not persisted
    }
  }, [onClose]);

  if (!show) return null;

  return (
    <Dialog open={show} onOpenChange={(open) => !open && handleClose()}>
      {/* It opens by itself: focus the dialog, not its first button, so no focus ring shows until the viewer tabs */}
      <DialogContent
        className="sm:max-w-sm"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement | null)?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>Welcome to IxWorld</DialogTitle>
        </DialogHeader>
        <DialogDescription asChild className="text-label space-y-3">
          <ul>
            {TIPS.map(({ icon: Icon, text }) => (
              <li key={text} className="flex items-center gap-3">
                <Icon className="text-tint size-4 shrink-0" aria-hidden />
                {text}
              </li>
            ))}
          </ul>
        </DialogDescription>
        <DialogFooter>
          {onStartTour && (
            <Button
              variant="outline"
              onClick={() => {
                handleClose();
                onStartTour();
              }}
            >
              Take the tour
            </Button>
          )}
          <Button onClick={handleClose}>Start</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
