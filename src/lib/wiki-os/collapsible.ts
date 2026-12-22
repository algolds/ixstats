// src/lib/wiki-os/collapsible.ts
// Show and Hide for a wiki article's `mw-collapsible` parts, on the live DOM. The stylesheet hides what a `mw-collapsed`
// part holds (content.css), so without this button nothing opens it. Navboxes have their own title toggle.

const TOGGLE = "wikios-collapse-toggle";

function setCollapsed(part: Element, toggle: Element, collapsed: boolean): void {
  part.classList.toggle("mw-collapsed", collapsed);
  toggle.setAttribute("aria-expanded", String(!collapsed));
  // The stylesheet draws the label, so the article's own text (quotes, highlights, narration) never holds it.
  toggle.setAttribute("aria-label", collapsed ? "Show" : "Hide");
}

/** Where the button goes: a table's caption or first row, a list's own first item, a block's heading. */
function toggleHost(part: HTMLElement): Element | undefined {
  const document = part.ownerDocument;
  if (part instanceof HTMLTableElement)
    return part.caption ?? Array.from(part.rows[0]?.cells ?? []).at(-1);
  if (part.matches("ul, ol")) {
    const item = document.createElement("li");
    part.prepend(item);
    return item;
  }
  let content = part.querySelector(":scope > .mw-collapsible-content");
  if (!content) {
    content = document.createElement("div");
    content.className = "mw-collapsible-content";
    content.append(...Array.from(part.childNodes));
    part.append(content);
  }
  const heading = part.firstElementChild;
  return heading && heading !== content ? heading : part;
}

const partsOf = (root: ParentNode) =>
  Array.from(root.querySelectorAll<HTMLElement>(".mw-collapsible")).filter(
    (part) => !part.closest(".navbox")
  );

const toggles = new WeakMap<Element, HTMLButtonElement>();

/** Gives every collapsible part in `root` its Show or Hide button. Safe to call again on the same DOM. */
export function addCollapseToggles(root: ParentNode): void {
  for (const part of partsOf(root)) {
    if (toggles.has(part)) continue;
    const host = toggleHost(part);
    if (!host) continue;
    const toggle = part.ownerDocument.createElement("button");
    toggle.type = "button";
    toggle.className = `mw-collapsible-toggle ${TOGGLE}`;
    toggle.addEventListener("click", () =>
      setCollapsed(part, toggle, !part.classList.contains("mw-collapsed"))
    );
    setCollapsed(part, toggle, part.classList.contains("mw-collapsed"));
    host.prepend(toggle);
    toggles.set(part, toggle);
  }
}

/** Opens the collapsed parts around `target` (a link's destination). True when one was closed. */
export function openAround(target: Element): boolean {
  let opened = false;
  for (let part = target.closest(".mw-collapsed"); part;) {
    const toggle = toggles.get(part);
    if (toggle) {
      setCollapsed(part, toggle, false);
      opened = true;
    }
    part = part.parentElement?.closest(".mw-collapsed") ?? null;
  }
  return opened;
}
