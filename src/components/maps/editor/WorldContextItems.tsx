"use client";

import {
  CursorPointer,
  DesignNib,
  Droplet,
  EditPencil,
  Globe,
  GridPlus,
  Link,
  Minus,
  Palette,
  Plus,
  Refresh,
  SeaAndSun,
  SeaWaves,
  Trash,
  Triangle,
} from "iconoir-react";
import type { MapContextHere } from "~/components/maps/core/MapContextMenu";
import type { SelectedCountry } from "~/components/maps/core/IxWorldMap";
import {
  DropdownMenuGroup,
  DropdownMenuGroupLabel,
  DropdownMenuItem,
} from "~/components/ui/dropdown-menu";
import type { ContinentPatchMode } from "~/lib/worldgen/continent-patch";
import { COASTLINE_LABELS, type SketchRequest } from "./building/building-types";

/** What a right-click can ask the nation inspector to open on the nation it lands on. */
export type NationAction = "edit-shape" | "link" | "generate" | "recolour" | "delete";

export interface WorldContextActions {
  /** Nation borders, water and colours (the realm's edit power) */
  canEdit: boolean;
  /** Coastline, terrain and continents (`map_coastline`) */
  canCoastline: boolean;
  canDeleteShape: boolean;
  onSelectNation: (country: SelectedCountry) => void;
  onNationAction: (country: SelectedCountry, action: NationAction) => void;
  /** Starts an on-map sketch with its first point at the click */
  onSketch: (req: SketchRequest, first: [number, number]) => void;
  /** A ready-made area around the click, opened in the New continent tool with a preview */
  onQuickArea: (center: [number, number], mode: ContinentPatchMode) => void;
  /** Previews the rivers and lakes the relief drains into around the click */
  onGenerateHydrology: (center: [number, number]) => void;
  /** Rebuilds the relief in the background, which works the drainage out again */
  onRecomputeDrainage: () => void;
}

/** The world editor's right-click items for the place under the cursor: the nation there, then building on land or sea. */
export function WorldContextItems({
  here,
  actions: a,
}: {
  here: MapContextHere;
  actions: WorldContextActions;
}) {
  const at: [number, number] = [here.lng, here.lat];
  const { country } = here;
  const sketch = (req: SketchRequest) => () => a.onSketch(req, at);
  const nation = (action: NationAction) => () => country && a.onNationAction(country, action);

  return (
    <>
      {country && (
        <DropdownMenuGroup>
          <DropdownMenuGroupLabel>{country.displayName}</DropdownMenuGroupLabel>
          <DropdownMenuItem onSelect={() => a.onSelectNation(country)}>
            <CursorPointer aria-hidden />
            Select
          </DropdownMenuItem>
          {a.canEdit && (
            <>
              <DropdownMenuItem onSelect={nation("edit-shape")}>
                <EditPencil aria-hidden />
                Edit shape
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={nation("link")}>
                <Link aria-hidden />
                MyCountry link…
              </DropdownMenuItem>
              {country.countryId && (
                <DropdownMenuItem onSelect={nation("generate")}>
                  <GridPlus aria-hidden />
                  Generate regions…
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={nation("recolour")}>
                <Palette aria-hidden />
                Recolour…
              </DropdownMenuItem>
            </>
          )}
          {a.canDeleteShape && (
            <DropdownMenuItem
              className="text-destructive focus:text-destructive"
              onSelect={nation("delete")}
            >
              <Trash aria-hidden />
              Delete shape…
            </DropdownMenuItem>
          )}
        </DropdownMenuGroup>
      )}

      {here.onLand && (a.canEdit || a.canCoastline) && (
        <DropdownMenuGroup>
          <DropdownMenuGroupLabel>Build here</DropdownMenuGroupLabel>
          {a.canEdit && (
            <>
              {!country && (
                <DropdownMenuItem
                  onSelect={sketch({ tab: "nation", kind: "polygon", label: "New nation" })}
                >
                  <DesignNib aria-hidden />
                  New nation
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                onSelect={sketch({
                  tab: "water",
                  kind: "line",
                  label: "River",
                  waterKind: "river",
                })}
              >
                <SeaWaves aria-hidden />
                Draw river
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={sketch({
                  tab: "water",
                  kind: "polygon",
                  label: "Lake",
                  waterKind: "lake",
                })}
              >
                <Droplet aria-hidden />
                Draw lake
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => a.onGenerateHydrology(at)}>
                <SeaWaves aria-hidden />
                Generate rivers
              </DropdownMenuItem>
            </>
          )}
          {a.canCoastline && (
            <>
              <DropdownMenuItem onSelect={() => a.onQuickArea(at, "terrain-only")}>
                <Triangle aria-hidden />
                Regenerate terrain
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={sketch({
                  tab: "coastline",
                  kind: "polygon",
                  label: COASTLINE_LABELS.cut,
                  operation: "cut",
                })}
              >
                <Minus aria-hidden />
                Cut land
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={a.onRecomputeDrainage}>
                <Refresh aria-hidden />
                Recompute drainage
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuGroup>
      )}

      {!here.onLand && a.canCoastline && (
        <DropdownMenuGroup>
          <DropdownMenuGroupLabel>Build here</DropdownMenuGroupLabel>
          <DropdownMenuItem onSelect={() => a.onQuickArea(at, "new-continent")}>
            <Globe aria-hidden />
            New continent
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={sketch({
              tab: "continent",
              kind: "polygon",
              label: "New continent",
              mode: "new-continent",
            })}
          >
            <DesignNib aria-hidden />
            Draw continent
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={sketch({
              tab: "coastline",
              kind: "polygon",
              label: COASTLINE_LABELS["add-island"],
              operation: "add-island",
            })}
          >
            <SeaAndSun aria-hidden />
            Add island
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={sketch({
              tab: "coastline",
              kind: "polygon",
              label: COASTLINE_LABELS.grow,
              operation: "grow",
            })}
          >
            <Plus aria-hidden />
            Grow land
          </DropdownMenuItem>
        </DropdownMenuGroup>
      )}
    </>
  );
}
