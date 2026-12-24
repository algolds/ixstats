import { withBasePath } from "~/lib/base-path";
import { althistoryCdnFileName, fileNameFromArtworkUrl } from "~/lib/cards/art-licence";
import { proxiedFileUrl } from "~/lib/realms/sources/wiki-file-info";
import { mediaWikiHostPattern } from "~/lib/wiki-os/config";

/** An absolute URL on the wiki's own host; group 1 is the path. */
const IXWIKI_URL = new RegExp(`^https?:\\/\\/${mediaWikiHostPattern()}\\/(.+)$`, "i");

/** Served by IxWiki's media proxy, which can shrink a picture. */
const IXWIKI_PROXY = "/api/mediawiki/ixwiki/";

/**
 * Converts a card artwork URL to use our proxy endpoint if needed, asking for a copy about `width` pixels wide where
 * the proxy can shrink it (IxWiki's files, whose originals run to many megabytes). Give the CSS width times two.
 */
export function proxyCardArtwork(artworkUrl: string | null | undefined, width?: number): string {
  const url = proxiedArtwork(artworkUrl);
  return width && url.includes(IXWIKI_PROXY) && !url.includes("?") ? `${url}?width=${width}` : url;
}

/**
 * The proxied URL of the original.
 * Supports:
 * 1. NationStates images (proxied via /api/proxy-ns-image)
 * 2. Wiki images (ixwiki, iiwiki, althistory, AltHistory's Fandom CDN and Commons uploads, through their media
 *    proxies; the CDN and Commons files by name, which the proxy resolves with `imageinfo`)
 * 3. Relative URLs (returns as-is, prepended with basePath)
 */
function proxiedArtwork(artworkUrl: string | null | undefined): string {
  // Return placeholder if no URL provided
  if (!artworkUrl) {
    return "/images/cards/lore-placeholder.svg";
  }

  // If relative URL, return prepended with basePath
  if (artworkUrl.startsWith("/")) {
    return withBasePath(artworkUrl);
  }

  const fandomFile = althistoryCdnFileName(artworkUrl);
  if (fandomFile) return proxiedFileUrl("althistory", null, fandomFile);

  const commonsFile = fileNameFromArtworkUrl(artworkUrl, "commons");
  if (commonsFile) return proxiedFileUrl("commons", null, commonsFile);

  // Handle Wiki URLs
  const ixwikiMatch = artworkUrl.match(IXWIKI_URL);
  if (ixwikiMatch) {
    return withBasePath(`/api/mediawiki/ixwiki/${ixwikiMatch[1]}`);
  }

  const iiwikiMatch = artworkUrl.match(/^https?:\/\/(?:www\.)?iiwiki\.(?:com|org|us|net)\/(.+)$/i);
  if (iiwikiMatch) {
    return withBasePath(`/api/mediawiki/iiwiki/${iiwikiMatch[1]}`);
  }

  const althistoryMatch = artworkUrl.match(/^https?:\/\/(?:www\.)?althistory\.fandom\.com\/(.+)$/i);
  if (althistoryMatch) {
    return withBasePath(`/api/mediawiki/althistory/${althistoryMatch[1]}`);
  }

  // Handle NationStates & other Wikimedia URLs (CORS / Same-Origin restricted)
  if (artworkUrl.includes("nationstates.net") || artworkUrl.includes("wikimedia.org")) {
    const encodedUrl = encodeURIComponent(artworkUrl);
    return withBasePath(`/api/proxy-ns-image?url=${encodedUrl}`);
  }

  // Return other external URLs as is
  return artworkUrl;
}

/**
 * Converts a NationStates image URL to use our proxy endpoint
 *
 * @param nsImageUrl - Direct NS image URL (e.g., https://www.nationstates.net/uploads/...)
 * @returns Proxied URL through our API route
 *
 * @example
 * ```ts
 * const proxied = proxyNSImage('https://www.nationstates.net/uploads/card_123.jpg');
 * // Returns: '/api/proxy-ns-image?url=https%3A%2F%2F...'
 * ```
 */
export function proxyNSImage(nsImageUrl: string | null | undefined): string {
  return proxyCardArtwork(nsImageUrl);
}
