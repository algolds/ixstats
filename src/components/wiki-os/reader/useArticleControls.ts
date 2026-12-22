"use client";
// src/components/wiki-os/reader/useArticleControls.ts
// What MediaWiki's own reader scripts do to an article: collapsible parts open and close, sortable tables sort, a
// navbox opens from its title, and a link into a closed part opens it.

import { useEffect, type RefObject } from "react";
import { addCollapseToggles, openAround } from "~/lib/wiki-os/collapsible";
import { addTableSorting } from "~/lib/wiki-os/table-sort";

function toggleNavbox(event: Event): void {
  const target = event.target as HTMLElement;
  const title = target.closest(".navbox-title");
  if (!title || target.closest("a")) return;
  event.stopPropagation();
  event.preventDefault();
  title
    .closest("div.navbox, [role='navigation'].navbox")
    ?.classList.toggle("wikios-navbox-expanded");
}

/** The element the location's hash names; a malformed escape names none. */
function hashTarget(): Element | null {
  try {
    return document.getElementById(decodeURIComponent(window.location.hash.slice(1)));
  } catch {
    return null;
  }
}

export function useArticleControls(
  contentRef: RefObject<HTMLElement | null>,
  bodyHtml: string,
  infoboxHtml: string | null
): void {
  useEffect(() => {
    const container = contentRef.current;
    if (!container) return;
    addCollapseToggles(container);
    addTableSorting(container);

    const revealHash = () => {
      const target = hashTarget();
      if (target && container.contains(target) && openAround(target)) target.scrollIntoView();
    };
    revealHash();
    container.addEventListener("click", toggleNavbox, true);
    window.addEventListener("hashchange", revealHash);
    return () => {
      container.removeEventListener("click", toggleNavbox, true);
      window.removeEventListener("hashchange", revealHash);
    };
  }, [contentRef, bodyHtml, infoboxHtml]);
}
