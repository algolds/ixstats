"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useUser } from "~/context/auth-context";
import { stripBasePath } from "~/lib/base-path";
import { cn } from "~/lib/utils";
import {
  getVisibleAppForPath,
  getVisibleApps,
  TAB_BAR_PRIORITY,
  type AppDefinition,
} from "~/lib/navigation/app-sections";
import { PreText } from "~/components/ui/pretext";
import { focusRing } from "~/components/ui/button";
import { HaloWell } from "./shared/HaloViewParts";

/** The launcher's apps: the sidebar's apps without its footer (Settings, Admin), in tab bar order. */
export function launcherApps(visibleApps: readonly AppDefinition[]): AppDefinition[] {
  const apps = visibleApps.filter((app) => app.placement !== "footer");
  const rank = (app: AppDefinition) => {
    const i = TAB_BAR_PRIORITY.indexOf(app.id);
    return i === -1 ? TAB_BAR_PRIORITY.length : i;
  };
  return apps.sort((a, b) => rank(a) - rank(b));
}

export interface LauncherAppsProps {
  /** The viewer's apps; the signed-in default when not given. */
  apps?: readonly AppDefinition[];
  onOpen: () => void;
}

/**
 * The apps grid Halo's search opens on before anything is typed (Spotlight-style: typing filters the apps and falls
 * through to everything else). It is the only app switcher on routes without the sidebar.
 */
export function LauncherApps({ apps, onOpen }: LauncherAppsProps) {
  const pathname = usePathname();
  const { user } = useUser();
  const visible = apps ?? getVisibleApps({ signedIn: Boolean(user), isAdmin: false });
  const activeAppId = getVisibleAppForPath(stripBasePath(pathname || "/"), visible)?.id;

  return (
    <nav aria-label="Apps">
      <HaloWell className="grid grid-cols-2 gap-1 p-1.5 sm:grid-cols-3">
        {launcherApps(visible).map((item) => {
          const Icon = item.icon;
          const active = item.id === activeAppId;
          return (
            <Link
              key={item.id}
              href={item.href}
              data-app={item.tint}
              onClick={onOpen}
              aria-current={active ? "page" : undefined}
              className={cn(
                "group rounded-row duration-fast flex items-center gap-2 px-3 py-2 transition-[color,background-color]",
                focusRing,
                active
                  ? "bg-fill-3 text-label"
                  : "text-label-secondary hover:bg-fill-4 hover:text-label"
              )}
            >
              {/* Every app wears its own tint (the link's data-app), stronger when it is the current one */}
              <div
                aria-hidden="true"
                className={cn(
                  "rounded-control-sm duration-fast text-tint flex size-8 shrink-0 items-center justify-center transition-colors",
                  active ? "bg-tint/20" : "bg-tint/10 group-hover:bg-tint/15"
                )}
              >
                <Icon className="size-4" />
              </div>
              <PreText className="text-caption font-medium" whiteSpace="nowrap">
                {item.label}
              </PreText>
              {active && (
                <div aria-hidden="true" className="bg-tint ml-auto size-1.5 rounded-full" />
              )}
            </Link>
          );
        })}
      </HaloWell>
    </nav>
  );
}
