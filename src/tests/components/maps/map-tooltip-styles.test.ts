/**
 * The map's hover tooltip is backed by the semantic popover tokens in both themes. Palette variables such as
 * `--color-gray-800` are not in the built theme unless a utility uses them, which left dark text with no backing.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

const css = readFileSync(path.join(process.cwd(), "src/styles/integrations.css"), "utf8");
const rules = [...css.matchAll(/^(\.ixmap-feature-tooltip[^{}]*)\{([^}]*)\}/gm)];
const body = (selector: string) =>
  rules.find(([, found]) => found!.trim() === `.ixmap-feature-tooltip ${selector}`)?.[2] ?? "";

describe(".ixmap-feature-tooltip", () => {
  it("is filled and lettered with the popover tokens", () => {
    const content = body(".maplibregl-popup-content");
    expect(content).toContain("background: var(--color-popover);");
    expect(content).toContain("color: var(--color-popover-foreground);");
    expect(content).toContain("var(--color-border)");
    expect(body(".ixmap-tt-type")).toContain("color: var(--color-muted-foreground);");
    expect(body(".ixmap-tt-type")).toContain("background: var(--color-muted);");
  });

  it("is left out of the popup reset, whose layered !important rules would strip its backing", () => {
    const reset = css.slice(css.indexOf("@layer base {"), css.indexOf("/* MapLibre GL Controls"));
    expect(reset).toContain(
      ".maplibregl-popup:not(.ixmap-feature-tooltip) .maplibregl-popup-content {"
    );
    expect(reset).not.toMatch(/^\s*\.maplibregl-popup-content/m);
  });

  it("uses no palette variable and needs no dark block of its own", () => {
    expect(rules).toHaveLength(2);
    expect(rules.map(([rule]) => rule).join("")).not.toMatch(/--color-(gray|white)/);
  });
});
