/**
 * cache-service.ts — Wiki Cache Service (Optimized Façade)
 *
 * Lightweight bridge wrapping PostgreSQL WikiArticle repository and WikiBridge.
 * Provides high-speed (<2ms) reads for country profiles. A sister wiki that cannot be
 * reached reads as a missing page here, as it always has. A page the wiki says it does not
 * have is remembered as missing for `MISSING_PROFILE_TTL_MS` (never an outage), so a title that does not exist
 * does not reach WikiBridge on every call.
 */

import { getArticleWikitext, type WikiSource } from "~/lib/wiki-os/adapters/mediawiki/bridge";
import { parseInfoboxWithTemplates, type UnifiedInfoboxData } from "./unified-parser";
import { cleanWikiMarkup } from "~/lib/wiki-os/transformers/wikitext-parser";
import { ArticleRepository } from "~/lib/wiki-os/core/article-repository";
import { Cache } from "~/lib/cache";
import { sameTitle } from "~/lib/wiki-os/core/title";
import { WikiUnavailableError } from "~/lib/wiki-os/upstream-guard";

interface WikiProfileSection {
  id: string;
  title: string;
  sourcePage?: string;
  sourceUrl?: string;
  content: string;
  classification: "PUBLIC" | "RESTRICTED" | "CONFIDENTIAL";
  importance: "critical" | "high" | "medium" | "low";
  lastModified: string;
  wordCount: number;
  images?: string[];
  links?: string[];
  linkCount?: number;
}

interface WikiCountryProfile {
  countryName: string;
  infobox: UnifiedInfoboxData | null;
  sections: WikiProfileSection[];
  flagUrl: string | null;
  lastUpdated: number;
  confidence: number;
  wikiSource?: WikiSource;
}

const profileMemoryCache = new Cache<any>({
  defaultTtlMs: 15 * 60 * 1000,
  maxSize: 150,
});

/** How long a country page the wiki does not have is believed missing. */
export const MISSING_PROFILE_TTL_MS = 2 * 60 * 1000;
/** Profiles found missing (`<wiki>:<name>`): their own cache, so a run of unknown names never evicts a real profile. */
const missingProfiles = new Cache<true>({ defaultTtlMs: MISSING_PROFILE_TTL_MS, maxSize: 1000 });

export class WikiCacheService {
  /**
   * Get parsed country profile with infobox and sections
   */
  async getCountryProfile(
    countryName: string,
    wikiSource: WikiSource = "ixwiki"
  ): Promise<WikiCountryProfile | null> {
    const cacheKey = `${wikiSource}:${countryName}`;
    const cached = profileMemoryCache.get(cacheKey);
    if (cached) return cached;
    if (missingProfiles.has(cacheKey)) return null;

    // 1. Try authoritative PostgreSQL article repository (<2ms)
    let wikitext: string | null = null;
    if (wikiSource === "ixwiki") {
      const article = await ArticleRepository.getArticleBySlug(countryName, "ixwiki");
      if (article?.wikitext) {
        wikitext = article.wikitext;
      }
    }

    // 2. Fallback to WikiBridge: a wiki that cannot be reached is a missing page now, never remembered as one
    if (!wikitext) {
      try {
        wikitext = (await getArticleWikitext(countryName, wikiSource))?.wikitext ?? null;
      } catch (error) {
        if (error instanceof WikiUnavailableError) return null;
        throw error;
      }
    }

    if (!wikitext) {
      missingProfiles.set(cacheKey, true);
      return null;
    }

    const infobox = parseInfoboxWithTemplates(wikitext, countryName);
    const sections: WikiProfileSection[] = [
      {
        id: "overview",
        title: "Overview",
        content: cleanWikiMarkup(wikitext.slice(0, 1500)),
        classification: "PUBLIC",
        importance: "high",
        lastModified: new Date().toISOString(),
        wordCount: wikitext.split(/\s+/).length,
      },
    ];

    const profile: WikiCountryProfile = {
      countryName,
      infobox,
      sections,
      flagUrl: infobox?.image_flag
        ? `/api/proxy-ns-image?url=${encodeURIComponent(infobox.image_flag)}`
        : null,
      lastUpdated: Date.now(),
      confidence: infobox ? 0.95 : 0.6,
      wikiSource,
    };

    profileMemoryCache.set(cacheKey, profile);
    return profile;
  }

  /**
   * Invalidate cached entries
   */
  invalidate(title: string, wikiSource: WikiSource = "ixwiki"): void {
    // The profile (`<wiki>:<name>`) and the parsed infobox (`parsed-infobox:<wiki>:<name>`), under any
    // spelling of the name they were asked for.
    const prefixes = [`${wikiSource}:`, `parsed-infobox:${wikiSource}:`];
    for (const key of profileMemoryCache.keys()) {
      const prefix = prefixes.find((candidate) => key.startsWith(candidate));
      if (prefix && sameTitle(key.slice(prefix.length), title, wikiSource)) {
        profileMemoryCache.delete(key);
      }
    }
    for (const key of missingProfiles.keys()) {
      if (
        key.startsWith(prefixes[0]!) &&
        sameTitle(key.slice(prefixes[0]!.length), title, wikiSource)
      ) {
        missingProfiles.delete(key);
      }
    }
  }

  /**
   * Clear all cache
   */
  clearCache(): void {
    profileMemoryCache.clear();
    missingProfiles.clear();
  }

  /**
   * Get custom cached object by key
   */
  async getCustomCache<T>(key: string): Promise<T | null> {
    return (profileMemoryCache.get(key) as unknown as T) ?? null;
  }

  /**
   * Set custom cached object by key
   */
  async setCustomCache(
    key: string,
    data: unknown,
    ttlMs: number = 24 * 60 * 60 * 1000
  ): Promise<void> {
    profileMemoryCache.set(key, data as any, ttlMs);
  }
}

export const wikiCacheService = new WikiCacheService();
