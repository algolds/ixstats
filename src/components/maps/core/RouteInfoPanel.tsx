"use client";

import { useState, memo, useMemo, type ComponentType, type ReactNode } from "react";
import {
  Xmark as X,
  MapPin,
  Dashboard as Gauge,
  Clock,
  Triangle as Mountain,
  Calendar,
  SystemRestart as Loader2,
  Trash as Trash2,
  EditPencil as Pencil,
  Check,
  Coins,
  PathArrow as Route,
  Wind,
} from "iconoir-react";
import { api } from "~/trpc/react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { OptionSelect } from "~/components/maps/shared/OptionSelect";
import { FacetMaterial } from "~/components/ui/facet";
import { Skeleton } from "~/components/ui/skeleton";
import { getRouteFamily } from "~/lib/economy/transport-costs";
import { calculateRouteTravelTime, KMH_PER_KNOT } from "~/lib/economy/travel-time";
import { Card } from "~/components/ui/card";
import { useNotify } from "~/hooks/useNotify";
import { useIsMobile } from "~/hooks/useIsMobile";
import { SnapBottomSheet } from "./SnapBottomSheet";
import {
  ROUTE_STATUSES,
  ROUTE_STATUS_OPTIONS,
  TYPE_META,
  formatSignedSpeed,
  initialEditSpeed,
  intermodalNote,
  routeBaseSpeed,
  routeGeometryPath,
  type RouteData,
  type RouteDisplayProperties,
  type RouteGeometry,
  type RouteStatus,
  type TravelTime,
} from "./route-info-model";

interface RouteInfoPanelProps {
  routeId: string;
  onClose: () => void;
  /** Whether the current user can edit this route (optional explicit override). */
  canEdit?: boolean;
  /** Signed-in user's owned countryId for ownership verification. */
  userCountryId?: string | null;
  /** Site/system admin override for route management. */
  isAdmin?: boolean;
  /** Called when user clicks 'Edit Path' to enter vertex editing */
  onEditPath?: (routeId: string) => void;
}

/** Inline edit / delete-confirmation state and the update/delete mutations for one route. */
function useRouteEditor(routeId: string, onClose: () => void) {
  const utils = api.useUtils();
  const notify = useNotify();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");
  const [status, setStatus] = useState("");
  const [speed, setSpeed] = useState<number | undefined>(undefined);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const invalidateRoutes = () => {
    void utils.transport.getAllRoutesGeoJSON.invalidate();
    void utils.transport.getCountryRoutes.invalidate();
  };

  const updateRoute = api.transport.updateRoute.useMutation({
    onSuccess: () => {
      void utils.transport.getRouteById.invalidate({ id: routeId });
      invalidateRoutes();
      setEditing(false);
    },
    onError: (err) => {
      notify.error("Failed to save route", err.message);
    },
  });

  const deleteRoute = api.transport.deleteRoute.useMutation({
    onSuccess: () => {
      invalidateRoutes();
      void utils.transport.getTransportStats.invalidate();
      onClose();
    },
    onError: (err) => {
      notify.error("Failed to delete route", err.message);
    },
  });

  const start = (route: RouteData, initialSpeed: number) => {
    setName(route.name ?? "");
    setStatus(route.status);
    setSpeed(initialSpeed);
    setEditing(true);
  };

  const save = (route: RouteData) => {
    if (!route.countryId) return;
    updateRoute.mutate({
      id: route.id,
      countryId: route.countryId,
      name: name || undefined,
      status: status as RouteStatus,
      speedKmh: speed != null && !isNaN(speed) && speed > 0 ? speed : undefined,
    });
  };

  return {
    editing,
    setEditing,
    name,
    setName,
    status,
    setStatus,
    speed,
    setSpeed,
    confirmingDelete,
    setConfirmingDelete,
    start,
    save,
    updateRoute,
    deleteRoute,
  };
}

type RouteEditor = ReturnType<typeof useRouteEditor>;

function StatRow({
  icon: Icon,
  label,
  children,
}: {
  icon?: ComponentType<{ className?: string }>;
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-label-secondary flex items-center gap-2">
        {Icon && <Icon className="h-3 w-3" />}
        {label}
      </span>
      {children}
    </div>
  );
}

function RouteHeader({
  route,
  editor,
  onClose,
}: {
  route: RouteData;
  editor: RouteEditor;
  onClose: () => void;
}) {
  const typeMeta = TYPE_META[route.routeType] ?? TYPE_META.road!;
  const TypeIcon = typeMeta.icon;
  return (
    <div className="border-separator flex items-start gap-2 border-b px-4 py-3">
      <TypeIcon className="text-label-secondary mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">
        {editor.editing ? (
          <Input
            value={editor.name}
            onChange={(e) => editor.setName(e.target.value)}
            aria-label="Route name"
            className="text-headline h-(--control-height-sm) px-2"
            placeholder="Route name"
            autoFocus
          />
        ) : (
          <h3 className="text-label text-headline truncate">
            {route.name ?? `${typeMeta.label} Route`}
          </h3>
        )}
        <div className="mt-0.5 flex items-center gap-2">
          <span className="text-label-secondary text-footnote">{typeMeta.label}</span>
          {editor.editing ? (
            <OptionSelect
              aria-label="Route status"
              size="sm"
              className="w-auto"
              value={editor.status}
              onValueChange={editor.setStatus}
              options={ROUTE_STATUS_OPTIONS}
            />
          ) : (
            <Badge
              variant={ROUTE_STATUSES[route.status as RouteStatus]?.badge ?? "success"}
              className="capitalize"
            >
              {route.status.replace("_", " ")}
            </Badge>
          )}
        </div>
      </div>
      <Button
        variant="ghost"
        size="icon"
        onClick={onClose}
        aria-label="Close route details"
        className="text-label-secondary -mt-1 -mr-2 h-8 w-8 shrink-0 rounded-full"
      >
        <X aria-hidden />
      </Button>
    </div>
  );
}

function RouteStats({
  route,
  travelTime,
  baseSpeed,
  editor,
}: {
  route: RouteData;
  travelTime: TravelTime;
  baseSpeed: number;
  editor: RouteEditor;
}) {
  const difficulty = route.terrainDifficulty;
  const diffPercent = Math.round((difficulty ?? 0) * 100);
  const diffBgClass =
    (difficulty ?? 0) > 0.7 ? "bg-destructive" : (difficulty ?? 0) > 0.4 ? "bg-yellow" : "bg-green";

  return (
    <div className="text-footnote space-y-2 px-4 py-3">
      <StatRow icon={Gauge} label="Length">
        <span className="font-medium tabular-nums">
          {route.lengthKm?.toLocaleString() ?? "–"} km
        </span>
      </StatRow>

      {difficulty != null && (
        <StatRow icon={Mountain} label="Terrain">
          <div className="flex items-center gap-2">
            <div className="bg-fill-3 h-1.5 w-16 overflow-hidden rounded-full">
              <div
                className={`h-full rounded-full ${diffBgClass}`}
                style={{ width: `${diffPercent}%` }}
              />
            </div>
            <span className="font-medium tabular-nums">{diffPercent}%</span>
          </div>
        </StatRow>
      )}

      <StatRow icon={Clock} label="Est. Travel Time">
        <span className="text-label font-semibold tabular-nums">{travelTime.formattedTime}</span>
      </StatRow>

      <StatRow icon={Gauge} label="Speed">
        {editor.editing ? (
          <div className="flex items-center gap-1">
            <Input
              type="number"
              min={5}
              max={2000}
              aria-label="Speed in km/h"
              value={editor.speed ?? ""}
              onChange={(e) => editor.setSpeed(e.target.value ? Number(e.target.value) : undefined)}
              className="text-footnote h-(--control-height-sm) w-20 px-2 text-right tabular-nums"
              placeholder={String(baseSpeed)}
            />
            <span className="text-label-secondary text-footnote">km/h</span>
          </div>
        ) : (
          <div className="flex items-center gap-2 tabular-nums">
            <span className="font-medium">{Math.round(travelTime.effectiveSpeedKmh)} km/h</span>
            {travelTime.terrainDragFactor < 1 && (
              <span className="text-footnote text-yellow/80">({Math.round(baseSpeed)} base)</span>
            )}
          </div>
        )}
      </StatRow>

      {Boolean(route.builtYear) && (
        <StatRow icon={Calendar} label="Built">
          <span className="font-medium tabular-nums">{route.builtYear}</span>
        </StatRow>
      )}

      {Boolean(route.isInternational) && (
        <StatRow label="International">
          <span className="text-tint font-medium">Yes</span>
        </StatRow>
      )}

      {route.country && (
        <StatRow label="Country">
          <span className="font-medium">{route.country.name}</span>
        </StatRow>
      )}
    </div>
  );
}

/** Sea routes: total time plus the current/wind system with the largest net effect. */
function SeaTransitDetails({
  sea,
  formattedTime,
}: {
  sea: NonNullable<TravelTime["sea"]>;
  formattedTime: string;
}) {
  const effect = sea.largestEffect;
  return (
    <div className="border-separator text-footnote space-y-2 border-t px-4 py-3">
      <h3 className="text-subhead text-label-secondary mb-2">Transit details</h3>
      <StatRow icon={Clock} label="Total time">
        <span className="text-label font-semibold tabular-nums">{formattedTime}</span>
      </StatRow>
      <StatRow icon={Gauge} label="Avg. speed">
        <span className="font-medium tabular-nums">
          {`${sea.averageSpeedKmh.toFixed(1)} km/h (${(sea.averageSpeedKmh / KMH_PER_KNOT).toFixed(1)} kn)`}
        </span>
      </StatRow>
      <div className="flex items-start justify-between gap-2">
        <span className="text-label-secondary flex shrink-0 items-center gap-2">
          <Wind className="h-3 w-3" /> Largest effect
        </span>
        {effect ? (
          <span className="min-w-0 text-right">
            <span className="block truncate font-medium">{effect.name}</span>
            <span
              className={`block tabular-nums ${effect.averageChangeKmh >= 0 ? "text-green" : "text-yellow"}`}
            >
              {formatSignedSpeed(effect.averageChangeKmh)}
            </span>
            <span className="text-label-secondary block">
              {effect.kind} · over {Math.round(effect.distanceKm).toLocaleString()} km
            </span>
          </span>
        ) : (
          <span className="text-label-secondary">None on this path</span>
        )}
      </div>
    </div>
  );
}

function RouteActions({
  route,
  editor,
  onEditPath,
}: {
  route: RouteData;
  editor: RouteEditor;
  onEditPath?: () => void;
}) {
  const { updateRoute, deleteRoute } = editor;

  if (editor.editing) {
    return (
      <div className="flex w-full items-center gap-1">
        <Button
          size="xs"
          onClick={() => editor.save(route)}
          disabled={updateRoute.isPending}
          className="flex-1"
        >
          {updateRoute.isPending ? (
            <Loader2 className="animate-spin" aria-hidden />
          ) : (
            <Check aria-hidden />
          )}
          Save
        </Button>
        <Button variant="outline" size="xs" onClick={() => editor.setEditing(false)}>
          Cancel
        </Button>
      </div>
    );
  }

  if (editor.confirmingDelete) {
    return (
      <div className="flex w-full items-center justify-between gap-2">
        <span className="text-destructive text-caption">Delete route?</span>
        <div className="flex items-center gap-1">
          <Button
            variant="destructive"
            size="xs"
            onClick={() => {
              if (route.countryId) {
                deleteRoute.mutate({ id: route.id, countryId: route.countryId });
              }
            }}
            disabled={deleteRoute.isPending}
          >
            {deleteRoute.isPending ? <Loader2 className="animate-spin" aria-hidden /> : "Confirm"}
          </Button>
          <Button variant="outline" size="xs" onClick={() => editor.setConfirmingDelete(false)}>
            Cancel
          </Button>
        </div>
      </div>
    );
  }

  return (
    <>
      <Button
        variant="ghost"
        size="xs"
        onClick={() => editor.start(route, initialEditSpeed(route))}
        className="text-label-secondary"
      >
        <Pencil aria-hidden /> Edit
      </Button>
      {onEditPath && (
        <Button variant="ghost" size="xs" onClick={onEditPath} className="text-label-secondary">
          <Route aria-hidden /> Edit path
        </Button>
      )}
      <Button
        variant="ghost"
        size="xs"
        onClick={() => editor.setConfirmingDelete(true)}
        disabled={deleteRoute.isPending}
        className="text-destructive hover:bg-destructive/10 hover:text-destructive"
      >
        <Trash2 aria-hidden /> Delete
      </Button>
    </>
  );
}

export const RouteInfoPanel = memo(function RouteInfoPanel({
  routeId,
  onClose,
  canEdit,
  userCountryId = null,
  isAdmin = false,
  onEditPath,
}: RouteInfoPanelProps) {
  const isMobile = useIsMobile();
  const {
    data: route,
    isLoading,
    error,
  } = api.transport.getRouteById.useQuery({ id: routeId }, { staleTime: 30_000 });
  const editor = useRouteEditor(routeId, onClose);

  const baseSpeed = route ? routeBaseSpeed(route) : 0;

  const seaPath = useMemo(
    () => routeGeometryPath(route?.geometry as RouteGeometry | null | undefined),
    [route?.geometry]
  );

  const travelTime = useMemo(
    () =>
      calculateRouteTravelTime({
        lengthKm: route?.lengthKm ?? 0,
        speedKmh: baseSpeed,
        routeType: route?.routeType ?? "rail",
        terrainDifficulty: route?.terrainDifficulty,
        stopsCount: route?.stopsResolved?.length ?? 0,
        seaPath,
      }),
    [
      route?.lengthKm,
      baseSpeed,
      route?.routeType,
      route?.terrainDifficulty,
      route?.stopsResolved?.length,
      seaPath,
    ]
  );

  const wrapDesktop = (content: ReactNode) => (
    <div
      onMouseDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      role="complementary"
      aria-label="Route details"
      className="absolute top-0 right-0 z-20 hidden h-full w-96 sm:block"
    >
      <FacetMaterial layer="chrome" className="flex h-full flex-col overflow-y-auto rounded-none">
        {content}
      </FacetMaterial>
    </div>
  );

  if (isLoading) {
    const skeleton = (
      <div className="space-y-3 p-4" aria-busy="true">
        <Skeleton className="h-5 w-2/3" />
        <Skeleton className="h-3 w-full" />
        <Skeleton className="h-3 w-5/6" />
      </div>
    );
    return isMobile ? (
      <SnapBottomSheet onClose={onClose} initialSnap="half">
        {skeleton}
      </SnapBottomSheet>
    ) : (
      wrapDesktop(skeleton)
    );
  }

  if (error || !route) {
    const empty = (
      <div className="p-4">
        <p className="text-label-secondary text-body">
          {error ? "Could not load route details." : "Route not found."}
        </p>
        <Button variant="link" size="xs" onClick={onClose} className="mt-1 px-0">
          Close
        </Button>
      </div>
    );
    return isMobile ? (
      <SnapBottomSheet onClose={onClose} initialSnap="half">
        {empty}
      </SnapBottomSheet>
    ) : (
      wrapDesktop(empty)
    );
  }

  const mayEditRoute =
    Boolean(route.countryId) &&
    (canEdit ?? Boolean(isAdmin || (userCountryId && route.countryId === userCountryId)));
  const props = (route.properties as RouteDisplayProperties | null) ?? {};
  const modalFamily = getRouteFamily(route.routeType);
  const note = intermodalNote(route, modalFamily);
  const typeMeta = TYPE_META[route.routeType] ?? TYPE_META.road!;

  const content = (
    <>
      <RouteHeader route={route} editor={editor} onClose={onClose} />
      <RouteStats route={route} travelTime={travelTime} baseSpeed={baseSpeed} editor={editor} />

      {travelTime.sea && (
        <SeaTransitDetails sea={travelTime.sea} formattedTime={travelTime.formattedTime} />
      )}

      {Boolean(props.costBillion || props.maintenanceCost) && (
        <div className="border-separator text-footnote space-y-2 border-t px-4 py-3">
          {Boolean(props.costBillion) && (
            <StatRow icon={Coins} label="Build cost">
              <span className="font-medium tabular-nums">
                {Number(props.costBillion).toFixed(2)}B
              </span>
            </StatRow>
          )}
          {Boolean(props.maintenanceCost) && (
            <StatRow label="Annual Maint.">
              <span className="font-medium tabular-nums">
                {Number(props.maintenanceCost).toFixed(3)}B/yr
              </span>
            </StatRow>
          )}
        </div>
      )}

      <div className="border-separator text-footnote space-y-2 border-t px-4 py-2">
        <StatRow label="Modal network">
          <span className="text-label font-medium capitalize">{modalFamily} Logistics</span>
        </StatRow>
        {note && (
          <Card variant="well" className="text-footnote px-3 py-2">
            <span className="text-label font-semibold">{note.title}</span>
            <p className="text-label-secondary text-footnote mt-0.5">{note.detail}</p>
          </Card>
        )}
      </div>

      {Boolean(route.stopsResolved?.length) && (
        <div className="border-separator border-t px-4 py-3">
          <h3 className="text-subhead text-label-secondary mb-2">
            Stops ({route.stopsResolved.length})
          </h3>
          <div className="space-y-1">
            {route.stopsResolved.map((stop, i) => (
              <div key={i} className="text-footnote flex items-center gap-2">
                <MapPin className="text-label-secondary h-3 w-3 shrink-0" />
                <span className="flex-1 truncate">
                  {stop.cityName ?? stop.name ?? `Stop ${i + 1}`}
                </span>
                {Boolean(stop.cityPopulation) && (
                  <span className="text-label-secondary text-footnote tabular-nums">
                    {Number(stop.cityPopulation).toLocaleString()}
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {mayEditRoute && (
        <div className="border-separator flex items-center justify-between gap-1 border-t px-4 py-2">
          <RouteActions
            route={route}
            editor={editor}
            onEditPath={onEditPath && (() => onEditPath(routeId))}
          />
        </div>
      )}
    </>
  );

  if (isMobile) {
    return (
      <SnapBottomSheet
        onClose={onClose}
        peekContent={
          <div className="flex items-center gap-3">
            <typeMeta.icon className="text-label-secondary h-5 w-5 shrink-0" aria-hidden />
            <div className="min-w-0 flex-1">
              <h3 className="text-label text-headline truncate">
                {route.name ?? `${typeMeta.label} Route`}
              </h3>
              <span className="text-label-secondary text-footnote">{typeMeta.label}</span>
            </div>
          </div>
        }
      >
        {content}
      </SnapBottomSheet>
    );
  }

  return wrapDesktop(content);
});
