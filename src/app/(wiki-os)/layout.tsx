import type { Metadata } from "next";
import localFont from "next/font/local";
import { cookies, headers } from "next/headers";
import { withBasePath } from "~/lib/base-path";
import { isStandaloneRequest } from "~/lib/system/standalone-detection";
import { WikiHalo } from "~/components/halo/plugins/wiki/WikiHalo";
import { MediaContextProvider } from "~/components/media/MediaContext";
import { MiniPlayer } from "~/components/media/MiniPlayer";
import { FontPreloads } from "~/components/wiki-os/shared/FontPreloads";
import { PortalTintSync } from "~/components/providers/PortalTintSync";
import { WikiChromePrefsProvider } from "~/components/wiki-os/shared/WikiChromePrefs";
import { parseChromePrefs } from "~/lib/wiki-os/chrome-prefs";

/**
 * The brand font of the footer (`--wikios-font-brand`), self-hosted from
 * public/fonts: one variable file, fetched only when a page actually sets text in it (no preload),
 * with a size-adjusted fallback so its arrival moves nothing.
 */
const hostGrotesk = localFont({
  src: "../../../public/fonts/HostGrotesk/HostGrotesk[wght].ttf",
  weight: "300 800",
  style: "normal",
  variable: "--font-host-grotesk",
  display: "swap",
  preload: false,
});

export const metadata: Metadata = {
  title: "WikiOS | Worldbuilding encyclopedia",
  description: "Native encyclopedia, lore, and worldbuilding OS",
  icons: [
    { rel: "icon", url: withBasePath("/favicon-wikios.svg"), type: "image/svg+xml" },
    { rel: "apple-touch-icon", url: withBasePath("/favicon-wikios.svg") },
  ],
};

/**
 * Media playback state is wiki-only (the article narrator), so it mounts here rather than in the root
 * layout.
 */
export default async function WikiosLayout({ children }: { children: React.ReactNode }) {
  const isStandalone = isStandaloneRequest(await headers());
  // What the chrome looks like for this reader (rail and companion collapsed, probably signed in):
  // the first paint is already that, so nothing moves when the client takes over.
  const chromePrefs = parseChromePrefs((await cookies()).getAll());

  return (
    <div data-app="wiki" className="contents">
      <PortalTintSync />
      <FontPreloads />
      <MediaContextProvider>
          <WikiChromePrefsProvider prefs={chromePrefs}>
            <div className={`${hostGrotesk.variable} wikios-brand-scope`}>
              <WikiHalo />
              {children}
              {!isStandalone && <MiniPlayer />}
            </div>
          </WikiChromePrefsProvider>
      </MediaContextProvider>
    </div>
  );
}
