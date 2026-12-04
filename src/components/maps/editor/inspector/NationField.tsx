"use client";

import { useState } from "react";
import { NavArrowDown, Plus, WarningTriangle } from "iconoir-react";
import { Button } from "~/components/ui/button";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "~/components/ui/command";
import { Label } from "~/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "~/components/ui/popover";

export interface NationOption {
  id: string;
  name: string;
}

interface NationFieldProps {
  /** The linked nation, or null for an unlinked shape */
  value: NationOption | null;
  nations: readonly NationOption[];
  onLink: (countryId: string) => void;
  onUnlink: () => void;
  /** Absent where the viewer may not create nations */
  onCreate?: (name: string) => void;
  busy?: boolean;
  /** Opens the picker on mount (a right-click's MyCountry link…) */
  defaultOpen?: boolean;
}

/**
 * Which nation a shape belongs to, in one searchable field: pick a nation to link it, None to unlink it, or create
 * a nation named what you typed from this shape.
 */
export function NationField({
  value,
  nations,
  onLink,
  onUnlink,
  onCreate,
  busy,
  defaultOpen = false,
}: NationFieldProps) {
  const [open, setOpen] = useState(defaultOpen);
  const [query, setQuery] = useState("");
  const typed = query.trim();
  const close = () => {
    setOpen(false);
    setQuery("");
  };

  return (
    <div className="space-y-1">
      <Label className="text-subhead">MyCountry link</Label>
      <Popover open={open} onOpenChange={(next) => (next ? setOpen(true) : close())}>
        <PopoverTrigger asChild>
          <Button variant="outline" className="w-full justify-between" disabled={busy} aria-label="MyCountry link">
            <span className="flex min-w-0 items-center gap-2 truncate">
              {!value && <WarningTriangle className="text-warning h-4 w-4 shrink-0" aria-hidden />}
              {value?.name ?? "Not linked to a MyCountry nation"}
            </span>
            <NavArrowDown aria-hidden />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-72 p-0">
          <Command>
            <CommandInput placeholder="Find a nation" value={query} onValueChange={setQuery} />
            <CommandList className="max-h-64 p-1">
              <CommandEmpty>No nation by that name.</CommandEmpty>
              {nations.map((n) => (
                <CommandItem
                  key={n.id}
                  value={n.name}
                  onSelect={() => {
                    if (n.id !== value?.id) onLink(n.id);
                    close();
                  }}
                >
                  {n.name}
                </CommandItem>
              ))}
              {value && (
                <CommandItem
                  value="__none__ None unlink"
                  onSelect={() => {
                    onUnlink();
                    close();
                  }}
                >
                  None (unlink)
                </CommandItem>
              )}
              {onCreate && typed && (
                <CommandItem
                  value={`__create__ ${typed}`}
                  onSelect={() => {
                    onCreate(typed);
                    close();
                  }}
                >
                  <Plus aria-hidden />
                  Create nation “{typed}” from this shape
                </CommandItem>
              )}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}
