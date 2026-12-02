// src/components/wiki-os/reader/placeholder-dom.ts
// Turns an article's coordinate links, map embeds and stat templates into placeholder elements the
// reader mounts React widgets on. It works on the DOM: parse, replace nodes, serialize. The HTML it
// gets is already sanitized, and string surgery on sanitized HTML is not safe (the serializer leaves
// `<` and `>` unescaped in attribute values, so a regex that looks for `<a ...>(.*?)</a>` can be
// made to end inside an attribute and publish the rest of it as live markup).

import type { WikiSource } from "~/lib/wiki-os/config";
import {
  MAX_SISTER_EMBEDS,
  SISTER_EMBED_SELECTOR,
  sisterEmbedRequestOf,
  type SisterEmbedRequest,
} from "~/lib/wiki-os/sister-embed";
import { SISTER_EMBED_CLASS } from "~/lib/wiki-os/sister-dom";
import { parseInert } from "~/lib/wiki-os/transformers/inert-dom";
import { safeDecodeURI } from "~/lib/wiki-os/transformers/safe-decode";

const COORDS_HREF = /Coords(?::|%3a)([^"|?#&]+)/i;
const MAP_EMBED_HREF = /MapEmbed(?::|%3a)([^"|?#&]+)/i;
const TEMPLATE_HREF = /Template(?::|%3a)([^"|?#&]+)/i;
const STAT_KEY = /^(?:MyCountry|CountryData|BusinessData):/;
/** `[[Coords:..]]`, `[[MapEmbed:..]]` (groups 1 to 3) or `{{MyCountry:..}}`-style stat templates (group 4). */
const RAW_PLACEHOLDER =
  /\[\[(Coords|MapEmbed):([^\]|]+)(?:\|([^\]]+))?\]\]|\{\{((?:MyCountry|CountryData|BusinessData):[^}\n]+?)\}\}/gi;

const SHOW_TEXT = 4; // NodeFilter.SHOW_TEXT

function coordsPlaceholder(document: Document, spec: string, label: string): HTMLElement {
  const [lat, lng, zoom] = safeDecodeURI(spec).split(",");
  const text = label || "Location";
  const element = document.createElement("span");
  element.className = "wikios-coords-placeholder";
  element.setAttribute("data-lat", lat || "0");
  element.setAttribute("data-lng", lng || "0");
  element.setAttribute("data-zoom", zoom || "4");
  element.setAttribute("data-label", text);
  element.textContent = text;
  return element;
}

function mapEmbedPlaceholder(document: Document, spec: string, options: string): HTMLElement {
  const [lat, lng, zoom] = safeDecodeURI(spec).split(",");
  const element = document.createElement("div");
  element.className = "wikios-map-embed-placeholder";
  element.setAttribute("data-lat", lat || "0");
  element.setAttribute("data-lng", lng || "0");
  element.setAttribute("data-zoom", zoom || "4");
  element.setAttribute("data-options", options);
  return element;
}

function statPlaceholder(document: Document, key: string): HTMLElement {
  const element = document.createElement("span");
  element.className = "wikios-stat-placeholder";
  element.setAttribute("data-key", key);
  return element;
}

/** The placeholder a link stands for, or null when it is an ordinary link. */
function placeholderForLink(document: Document, anchor: Element): HTMLElement | null {
  const href = anchor.getAttribute("href") ?? "";
  const label = (anchor.textContent ?? "").trim();
  const coords = COORDS_HREF.exec(href)?.[1];
  if (coords) return coordsPlaceholder(document, coords, label);
  const mapEmbed = MAP_EMBED_HREF.exec(href)?.[1];
  if (mapEmbed) return mapEmbedPlaceholder(document, mapEmbed, label);
  const template = TEMPLATE_HREF.exec(href)?.[1];
  const key = template ? safeDecodeURI(template) : "";
  return STAT_KEY.test(key) ? statPlaceholder(document, key) : null;
}

/** `text` with each raw `[[Coords:..]]` / `{{CountryData:..}}` replaced by its placeholder, or null when it has none. */
function placeholdersInText(document: Document, text: string): DocumentFragment | null {
  const fragment = document.createDocumentFragment();
  let last = 0;
  for (const match of text.matchAll(RAW_PLACEHOLDER)) {
    const [whole, kind, spec, label, statKey] = match;
    fragment.append(text.slice(last, match.index));
    if (statKey) fragment.append(statPlaceholder(document, statKey));
    else if (kind?.toLowerCase() === "coords") {
      fragment.append(coordsPlaceholder(document, spec ?? "", label ?? ""));
    } else fragment.append(mapEmbedPlaceholder(document, spec ?? "", label ?? ""));
    last = match.index + whole.length;
  }
  if (last === 0) return null;
  fragment.append(text.slice(last));
  return fragment;
}

function textNodesOf(document: Document, root: DocumentFragment): Text[] {
  const walker = document.createTreeWalker(root, SHOW_TEXT);
  const nodes: Text[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement?.tagName;
    if (parent !== "SCRIPT" && parent !== "STYLE") nodes.push(node as Text);
  }
  return nodes;
}

/**
 * `html` with its coordinate links, map embeds and stat templates (links and raw `{{...}}` text)
 * replaced by placeholder elements, and its iframes removed. The DOM does the work; outside a
 * browser the HTML comes back untouched.
 */
export function injectPlaceholderElements(html: string): string {
  const parsed = parseInert(html);
  if (!parsed) return html;
  const { template, document, content } = parsed;

  for (const iframe of Array.from(content.querySelectorAll("iframe"))) iframe.remove();
  for (const anchor of Array.from(content.querySelectorAll("a[href]"))) {
    const placeholder = placeholderForLink(document, anchor);
    if (placeholder) anchor.replaceWith(placeholder);
  }
  for (const node of textNodesOf(document, content)) {
    const fragment = placeholdersInText(document, node.data);
    if (fragment) node.replaceWith(fragment);
  }

  // Serialized where it was parsed: the nodes never leave the inert template.
  return template.innerHTML;
}

/** The stat keys `html` asks for: stat placeholders, stat template links and raw stat templates. */
export function extractStatKeys(html: string): string[] {
  const parsed = parseInert(html);
  if (!parsed) return [];
  const { document, content } = parsed;

  const keys = new Set<string>();
  for (const element of Array.from(
    content.querySelectorAll(".wikios-stat-placeholder[data-key]")
  )) {
    keys.add(element.getAttribute("data-key") ?? "");
  }
  for (const anchor of Array.from(content.querySelectorAll("a[href]"))) {
    const template = TEMPLATE_HREF.exec(anchor.getAttribute("href") ?? "")?.[1];
    const key = template ? safeDecodeURI(template) : "";
    if (STAT_KEY.test(key)) keys.add(key);
  }
  for (const node of textNodesOf(document, content)) {
    for (const match of node.data.matchAll(RAW_PLACEHOLDER)) {
      if (match[4]) keys.add(match[4]);
    }
  }
  keys.delete("");
  return Array.from(keys);
}

/** A node of the live article the reader mounts a React widget on (`ArticleWidgetPortals`). */
export type PortalTarget =
  | {
      element: Element;
      type: "coords";
      data: { lat: number; lng: number; zoom: number; label: string };
    }
  | {
      element: Element;
      type: "map-embed";
      data: { lat: number; lng: number; zoom: number; options: string };
    }
  | {
      element: Element;
      type: "realm-map";
      data: {
        realm: string;
        mode: "interactive" | "static";
        style?: string;
        template?: "poster" | "wiki-banner" | "atlas-page" | "locator" | "detail";
        bbox?: [number, number, number, number] | null;
        title?: string;
        height?: number;
      };
    }
  | { element: Element; type: "stat"; data: { key: string } }
  | { element: Element; type: "sister"; data: SisterEmbedRequest };

function mapAttrs(element: Element): { lat: number; lng: number; zoom: number } {
  return {
    lat: parseFloat(element.getAttribute("data-lat") || "0"),
    lng: parseFloat(element.getAttribute("data-lng") || "0"),
    zoom: parseInt(element.getAttribute("data-zoom") || "4", 10),
  };
}

/** The elements matching `selector` that are not a live embed's content (nested embeds mount nothing). */
function outsideEmbeds(container: Element, selector: string): Element[] {
  return Array.from(container.querySelectorAll(selector)).filter(
    (element) => !element.closest(`.${SISTER_EMBED_CLASS}`)
  );
}

/**
 * The first `MAX_SISTER_EMBEDS` `Template:Sister` boxes that ask for an embed WikiOS can show, outside any embed and
 * not nested inside another box.
 */
function sisterTargets(container: Element): PortalTarget[] {
  const targets: PortalTarget[] = [];
  for (const element of outsideEmbeds(container, SISTER_EMBED_SELECTOR)) {
    if (targets.length === MAX_SISTER_EMBEDS) break;
    if (element.parentElement?.closest(SISTER_EMBED_SELECTOR)) continue;
    const request = sisterEmbedRequestOf(element);
    if (request) targets.push({ element, type: "sister", data: request });
  }
  return targets;
}

/**
 * The widget placeholders and `Template:Sister` boxes of the live article, outside any live embed. Only an IxWiki
 * page has any: another wiki's page never mounts IxStates widgets or embeds (its HTML is that wiki's, read-only), so
 * it has none.
 */
export function readPortalTargets(container: Element, source: WikiSource): PortalTarget[] {
  if (source !== "ixwiki") return [];
  const targets: PortalTarget[] = [];
  for (const element of outsideEmbeds(container, ".wikios-coords-placeholder")) {
    const label = element.getAttribute("data-label") || "Location";
    targets.push({ element, type: "coords", data: { ...mapAttrs(element), label } });
  }
  for (const element of outsideEmbeds(container, ".wikios-map-embed-placeholder")) {
    const options = element.getAttribute("data-options") || "";
    targets.push({ element, type: "map-embed", data: { ...mapAttrs(element), options } });
  }
  const MAX_REALM_MAP_EMBEDS = 6;
  const SAFE_SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/i;
  let realmMapCount = 0;
  for (const element of outsideEmbeds(container, ".wikios-realm-map-placeholder")) {
    if (realmMapCount >= MAX_REALM_MAP_EMBEDS) break;
    const rawRealm = (element.getAttribute("data-realm") || "ixnay").trim();
    if (!SAFE_SLUG.test(rawRealm)) continue;
    const mode = element.getAttribute("data-mode") === "static" ? "static" : "interactive";
    const rawStyle = element.getAttribute("data-style")?.trim() || undefined;
    const style = rawStyle && SAFE_SLUG.test(rawStyle) ? rawStyle : undefined;
    const rawTpl = element.getAttribute("data-template");
    const template =
      rawTpl === "poster" || rawTpl === "wiki-banner" || rawTpl === "atlas-page" || rawTpl === "locator" || rawTpl === "detail"
        ? rawTpl
        : undefined;
    const rawBBox = element.getAttribute("data-bbox");
    let bbox: [number, number, number, number] | undefined;
    if (rawBBox) {
      const nums = rawBBox.split(",").map((s) => Number(s.trim()));
      if (
        nums.length === 4 &&
        nums.every(Number.isFinite) &&
        nums[0]! < nums[2]! &&
        nums[1]! < nums[3]! &&
        nums[0]! >= -180 &&
        nums[2]! <= 180 &&
        nums[1]! >= -90 &&
        nums[3]! <= 90
      ) {
        bbox = nums as [number, number, number, number];
      }
    }
    const title = element.getAttribute("data-title") || undefined;
    const h = Number(element.getAttribute("data-height"));
    const height = Number.isFinite(h) && h > 0 ? h : undefined;
    realmMapCount += 1;
    targets.push({ element, type: "realm-map", data: { realm: rawRealm, mode, style, template, bbox, title, height } });
  }
  for (const element of outsideEmbeds(container, ".wikios-stat-placeholder")) {
    targets.push({ element, type: "stat", data: { key: element.getAttribute("data-key") || "" } });
  }
  return [...targets, ...sisterTargets(container)];
}
