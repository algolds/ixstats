import React from "react";
import { act, render, screen } from "@testing-library/react";
import { CommandPalette } from "~/components/halo";
import { LauncherApps, launcherApps } from "~/components/halo/views/LauncherApps";
import { SearchView } from "~/components/halo/views/SearchView";
import { getVisibleApps } from "~/lib/navigation/app-sections";

let mockPathname = "/dashboard";

jest.mock("next/navigation", () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({ push: jest.fn() }),
}));

jest.mock("~/trpc/react", () => ({
  api: {
    countries: { getSelectList: { useQuery: () => ({ data: undefined, isLoading: false }) } },
    realms: { getSelectList: { useQuery: () => ({ data: undefined, isLoading: false }) } },
    wikios: { advancedSearch: { useQuery: () => ({ data: undefined, isFetching: false }) } },
    notifications: { getUnreadCount: { useQuery: () => ({ data: { count: 0 } }) } },
  },
}));

jest.mock("~/context/auth-context", () => ({
  useUser: () => ({ user: { id: "user-1" }, isLoaded: true, isSignedIn: true }),
  useAuth: () => ({ signOut: jest.fn() }),
}));
jest.mock("~/context/theme-context", () => ({
  useTheme: () => ({ toggleTheme: jest.fn(), toggleCompactMode: jest.fn() }),
}));
jest.mock("~/hooks/useSoundSettings", () => ({
  useSoundSettings: () => ({ enabled: false, setEnabled: jest.fn() }),
}));
jest.mock("~/hooks/useNotify", () => ({ useNotify: () => ({}) }));
jest.mock("~/hooks/usePermissions", () => ({ useCanOpenAdmin: () => false }));
jest.mock("~/hooks/useContextHour", () => ({ useContextHour: () => 10 }));
jest.mock("~/hooks/usePlayAsTarget", () => ({ usePlayAsTarget: () => "" }));

jest.mock("~/components/providers/FacetMotionConfig", () => ({
  useFacetReducedMotion: () => true,
}));

jest.mock("~/components/ui/pretext", () => ({
  PreText: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
}));

describe("the launcher's apps", () => {
  beforeEach(() => {
    mockPathname = "/dashboard";
  });

  it("orders the sidebar's apps by tab bar priority and leaves out the footer (Settings, Admin)", () => {
    const apps = getVisibleApps({ signedIn: true, isAdmin: true, canOpenAdmin: true });
    expect(launcherApps(apps).map((a) => a.label)).toEqual([
      "Home",
      "MyCountry",
      "Maps",
      "Realms",
      "Wiki",
      "ThinkPages",
      "Vault",
      "Labs",
      "Help",
    ]);

    render(<LauncherApps apps={apps} onOpen={jest.fn()} />);
    expect(screen.queryByRole("link", { name: "Admin" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Settings" })).toBeNull();
    expect(screen.getByRole("link", { name: "Vault" })).toBeInTheDocument();
  });

  it("hides apps the viewer switched off", () => {
    const apps = getVisibleApps({
      signedIn: true,
      isAdmin: false,
      hasLabsAccess: false,
      navigationSettings: { showMapsTab: false, showLabsTab: false, showHelpTab: false },
    });
    render(<LauncherApps apps={apps} onOpen={jest.fn()} />);
    expect(screen.queryByRole("link", { name: "Maps" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Labs" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Help" })).toBeNull();
  });

  it("marks the app that owns a sub-route, like /util/recent-changes and /exchange", () => {
    const apps = getVisibleApps({ signedIn: true, isAdmin: false, hasLabsAccess: true });

    mockPathname = "/util/recent-changes";
    const { rerender } = render(<LauncherApps apps={apps} onOpen={jest.fn()} />);
    expect(screen.getByRole("link", { name: "Wiki" })).toHaveAttribute("aria-current", "page");

    mockPathname = "/exchange";
    rerender(<LauncherApps apps={apps} onOpen={jest.fn()} />);
    expect(screen.getByRole("link", { name: "Labs" })).toHaveAttribute("aria-current", "page");
  });
});

describe("search as the launcher", () => {
  const apps = getVisibleApps({ signedIn: true, isAdmin: false });
  const onPage = {
    id: "p",
    type: "command",
    title: "Edit this page",
    action: jest.fn(),
    metadata: { category: "On this page" },
  };
  const destination = {
    id: "d",
    type: "command",
    title: "Dashboard",
    action: jest.fn(),
    metadata: { category: "System" },
  };
  const view = (searchQuery: string, searchFilter: "all" | "countries" = "all") => (
    <SearchView
      searchQuery={searchQuery}
      searchFilter={searchFilter}
      debouncedSearchQuery={searchQuery}
      searchResults={[onPage, destination] as never}
      closeDropdown={jest.fn()}
      apps={apps}
    />
  );

  it("opens on the apps grid with only this page's commands under it", () => {
    render(view(""));
    expect(screen.getByRole("navigation", { name: "Apps" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /Edit this page/ })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /Dashboard/ })).toBeNull();
  });

  it("gives way to the results once the viewer types or picks a filter", () => {
    const { rerender } = render(view("dash"));
    expect(screen.queryByRole("navigation", { name: "Apps" })).toBeNull();
    expect(screen.getByRole("option", { name: /Dashboard/ })).toBeInTheDocument();
    rerender(view("", "countries"));
    expect(screen.queryByRole("navigation", { name: "Apps" })).toBeNull();
  });

  it("leaves no separate Apps button on chromeless routes", async () => {
    mockPathname = "/mycountry/map-editor";
    render(<CommandPalette trayApps={apps} />);
    await act(async () => {});
    expect(screen.queryByRole("button", { name: "Apps" })).toBeNull();
    expect(screen.getByRole("button", { name: "Search" })).toBeInTheDocument();
  });
});
