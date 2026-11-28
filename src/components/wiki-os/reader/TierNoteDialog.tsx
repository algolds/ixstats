"use client";
// The dialog both lore tier surfaces use to take a short note with a decision: the editor's reject reason and the
// queue's steward note.

import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "~/components/ui/dialog";
import { Textarea } from "~/components/ui/textarea";

export const MAX_TIER_NOTE = 500;

interface TierNoteDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  note: string;
  onNoteChange: (note: string) => void;
  confirmLabel: string;
  confirmDisabled: boolean;
  onConfirm: () => void;
}

export function TierNoteDialog({
  open,
  onOpenChange,
  title,
  description,
  note,
  onNoteChange,
  confirmLabel,
  confirmDisabled,
  onConfirm,
}: TierNoteDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md gap-4 p-5">
        <DialogHeader>
          <DialogTitle className="text-headline">{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <Textarea
          value={note}
          maxLength={MAX_TIER_NOTE}
          onChange={(event) => onNoteChange(event.target.value)}
          aria-label="Reason"
        />
        <DialogFooter>
          <Button disabled={confirmDisabled} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
