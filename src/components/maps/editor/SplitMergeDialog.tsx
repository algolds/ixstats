"use client";

import React, { useState } from "react";
import { Cut as Scissors, GitMerge as Merge } from "iconoir-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "~/components/ui/dialog";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";

interface SplitDialogProps {
  type: "split";
  featureName: string;
  onConfirm: (nameA: string, nameB: string) => void;
  onCancel: () => void;
  isLoading: boolean;
}

interface MergeDialogProps {
  type: "merge";
  featureNames: string[];
  onConfirm: (newName: string) => void;
  onCancel: () => void;
  isLoading: boolean;
}

type SplitMergeDialogProps = SplitDialogProps | MergeDialogProps;

export const SplitMergeDialog = React.memo(function SplitMergeDialog(props: SplitMergeDialogProps) {
  const [nameA, setNameA] = useState("");
  const [nameB, setNameB] = useState("");
  const [newName, setNewName] = useState("");

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (props.type === "split") {
      if (nameA.trim() && nameB.trim()) {
        props.onConfirm(nameA.trim(), nameB.trim());
      }
    } else {
      if (newName.trim()) {
        props.onConfirm(newName.trim());
      }
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !props.isLoading && props.onCancel()}>
      <DialogContent className="rounded-card p-5 sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {props.type === "split" ? (
              <Scissors className="text-label-secondary h-5 w-5" aria-hidden />
            ) : (
              <Merge className="text-label-secondary h-5 w-5" aria-hidden />
            )}
            {props.type === "split"
              ? `Split ${props.featureName}?`
              : `Merge ${props.featureNames.join(", ")}?`}
          </DialogTitle>
          <DialogDescription>
            {props.type === "split"
              ? "Undo (Ctrl+Z) restores the original."
              : "Undo (Ctrl+Z) restores the originals."}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit}>
          {props.type === "split" ? (
            <div className="space-y-3">
              <div>
                <label
                  htmlFor="split-merge-a"
                  className="text-label-secondary text-caption mb-1 block"
                >
                  First nation name
                </label>
                <Input
                  id="split-merge-a"
                  value={nameA}
                  onChange={(e) => setNameA(e.target.value)}
                  autoFocus
                />
              </div>
              <div>
                <label
                  htmlFor="split-merge-b"
                  className="text-label-secondary text-caption mb-1 block"
                >
                  Second nation name
                </label>
                <Input
                  id="split-merge-b"
                  value={nameB}
                  onChange={(e) => setNameB(e.target.value)}
                />
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div>
                <label
                  htmlFor="split-merge-new"
                  className="text-label-secondary text-caption mb-1 block"
                >
                  Nation name
                </label>
                <Input
                  id="split-merge-new"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  autoFocus
                />
              </div>
            </div>
          )}

          <div className="mt-4 flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={props.onCancel}
              disabled={props.isLoading}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={
                props.isLoading ||
                (props.type === "split" ? !nameA.trim() || !nameB.trim() : !newName.trim())
              }
            >
              {props.isLoading ? (
                props.type === "split" ? (
                  "Splitting…"
                ) : (
                  "Merging…"
                )
              ) : props.type === "split" ? (
                <>
                  <Scissors className="h-4 w-4" />
                  Split
                </>
              ) : (
                <>
                  <Merge className="h-4 w-4" />
                  Merge
                </>
              )}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
});
