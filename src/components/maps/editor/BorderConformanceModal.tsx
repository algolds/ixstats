"use client";

import { Button } from "~/components/ui/button";
import { memo } from "react";
import { WarningTriangle as AlertTriangle, Check, MapPin } from "iconoir-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "~/components/ui/dialog";
import { Card } from "~/components/ui/card";

interface BorderConformanceModalProps {
  open: boolean;
  onClose: () => void;
  clippedNames: string[];
  onAccept: () => void;
}

export const BorderConformanceModal = memo(function BorderConformanceModal({
  open,
  onClose,
  clippedNames,
  onAccept,
}: BorderConformanceModalProps) {
  if (clippedNames.length === 0) return null;

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent aria-describedby={undefined} className="rounded-card max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <AlertTriangle className="text-yellow h-5 w-5" aria-hidden />
            {clippedNames.length === 1
              ? "1 region clipped to the border"
              : `${clippedNames.length} regions clipped to the border`}
          </DialogTitle>
        </DialogHeader>

        <Card variant="well" padding="none" className="max-h-[200px] overflow-y-auto">
          {clippedNames.map((name) => (
            <div
              key={name}
              className="border-separator flex items-center gap-2 border-b px-3 py-2 last:border-0"
            >
              <MapPin className="text-label-secondary h-3.5 w-3.5 shrink-0" aria-hidden />
              <span className="text-label text-body">{name}</span>
            </div>
          ))}
        </Card>

        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" size="sm" onClick={onClose}>
            Review manually
          </Button>
          <Button variant="ghost" size="sm" onClick={onAccept}>
            <Check className="h-3.5 w-3.5" />
            Accept all
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
});
