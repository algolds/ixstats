import { render, screen } from "@testing-library/react";
import { NarratorProgress } from "~/components/halo/views/compact/NarratorProgress";

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as never;

describe("Halo keyboard paths", () => {
  it("eases the progress fill with the Facet token", () => {
    render(<NarratorProgress value={10} color="var(--tint)" />);
    const fill = screen.getByRole("progressbar").firstElementChild;
    expect(fill?.className).toContain("ease-out-facet");
  });

  it("shows narration as read-only progress", () => {
    render(<NarratorProgress value={42.4} color="var(--tint)" />);
    expect(screen.getByRole("progressbar", { name: "Narration progress" })).toHaveAttribute(
      "aria-valuenow",
      "42"
    );
    expect(screen.queryByRole("button")).toBeNull();
  });
});
