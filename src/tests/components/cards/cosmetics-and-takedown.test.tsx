import { fireEvent, render, screen } from "@testing-library/react";

let mockReduceMotion = false;

jest.mock("~/components/providers/FacetMotionConfig", () => ({
  useFacetReducedMotion: () => mockReduceMotion,
}));

jest.mock("~/trpc/react", () => ({
  api: {
    nsImport: {
      getVerificationUrl: {
        useQuery: () => ({ data: { url: "https://www.nationstates.net/page=verify_login" } }),
      },
      requestSelfServiceTakedown: {
        useMutation: () => ({
          mutate: jest.fn(),
          reset: jest.fn(),
          isPending: false,
          data: undefined,
          error: null,
        }),
      },
    },
  },
}));

import { CosmeticParticlesCanvas } from "~/components/vault/CosmeticParticlesCanvas";
import { drift } from "~/lib/particles/drift-canvas";
import { AvatarGlow } from "~/components/vault/AvatarGlow";
import { NeonFrameOverlay } from "~/components/vault/NeonFrameOverlay";
import { CardTakedownVerificationModal } from "~/components/cards/display/CardTakedownVerificationModal";

beforeEach(() => {
  mockReduceMotion = false;
});

describe("CosmeticParticlesCanvas and shared cosmetics reduced-motion stillness", () => {
  it("draws the style's shapes while on screen, and nothing under Reduce Motion", () => {
    const drawImage = jest.fn();
    const context = {
      ...{ setTransform: jest.fn(), clearRect: jest.fn(), save: jest.fn(), restore: jest.fn() },
      ...{ translate: jest.fn(), rotate: jest.fn(), drawImage },
    };
    jest.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as never);
    jest.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(200);
    jest.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(280);
    const frames: FrameRequestCallback[] = [];
    jest.spyOn(window, "requestAnimationFrame").mockImplementation((next) => frames.push(next));
    const cancel = jest.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
    const realObservers = [globalThis.ResizeObserver, globalThis.IntersectionObserver] as const;
    let show: (visible: boolean) => void = () => {};
    globalThis.ResizeObserver = class {
      constructor(private readonly resized: () => void) {}
      observe() {
        this.resized();
      }
      disconnect() {}
    } as never;
    globalThis.IntersectionObserver = class {
      constructor(changed: (entries: { isIntersecting: boolean }[]) => void) {
        show = (visible) => changed([{ isIntersecting: visible }]);
      }
      observe() {}
      disconnect() {}
    } as never;

    try {
      mockReduceMotion = true;
      const { container, rerender, unmount } = render(
        <CosmeticParticlesCanvas style="autumn" containerType="frame" />
      );
      expect(container.firstChild).toBeNull();

      mockReduceMotion = false;
      rerender(<CosmeticParticlesCanvas style="autumn" containerType="frame" />);
      expect(container.querySelector("canvas")).toHaveAttribute("aria-hidden", "true");
      expect(frames).toHaveLength(0);

      show(true);
      frames[0]?.(16);
      // 18 per 400×400 px on a 200×280 card
      expect(drawImage).toHaveBeenCalledTimes(7);
      const image = drawImage.mock.calls[0]?.[0] as HTMLImageElement;
      const svg = atob(image.src.replace("data:image/svg+xml;base64,", ""));
      expect(svg).toMatch(/^<svg width="24" height="24" /);

      cancel.mockClear();
      show(false);
      expect(cancel).toHaveBeenCalledWith(2);
      expect(frames).toHaveLength(2);
      unmount();
    } finally {
      [globalThis.ResizeObserver, globalThis.IntersectionObserver] = realObservers;
      jest.restoreAllMocks();
    }
  });

  it("brings a shape that leaves one edge back in from the other", () => {
    expect(drift(50, 1, 100, 8)).toBe(51);
    expect(drift(107.5, 1, 100, 8)).toBe(-8);
    expect(drift(-7.5, -1, 100, 8)).toBe(108);
  });

  it("renders AvatarGlow and NeonFrameOverlay via card-art.css classes and gates particles under Reduce Motion", () => {
    mockReduceMotion = true;
    const { container } = render(
      <div>
        <AvatarGlow
          avatarGlow={{ enabled: true, color: "gold", intensity: "medium", style: "imperial" }}
        >
          <span>Avatar</span>
        </AvatarGlow>
        <NeonFrameOverlay neonFrame={{ enabled: true, color: "ruby", style: "ruby" }} />
      </div>
    );

    const glow = container.querySelector(".cosmetic-avatar-glow");
    expect(glow).toHaveAttribute("data-glow-style", "imperial");
    expect(container.querySelector(".cosmetic-avatar-aura")).not.toBeNull();

    const frame = container.querySelector(".cosmetic-neon-frame");
    expect(frame).toHaveAttribute("data-frame-style", "ruby");
    expect(container.querySelector(".cosmetic-neon-shimmer")).toBeNull();
  });
});

describe("CardTakedownVerificationModal Facet overlay and form primitives", () => {
  it("uses native facet-overlay DialogContent, Label htmlFor bindings, and Input controls", () => {
    render(
      <CardTakedownVerificationModal
        isOpen
        onClose={jest.fn()}
        cardId="c1"
        cardTitle="Testlandia"
        nsCardId={42}
        season={3}
      />
    );

    const dialog = screen.getByRole("dialog", { name: "Content removal request" });
    expect(dialog.className).not.toContain("bg-surface");

    const nationInput = screen.getByLabelText(/Nation name/i);
    const tokenInput = screen.getByLabelText(/Verification token/i);
    expect(nationInput).toHaveValue("Testlandia");

    fireEvent.change(tokenInput, { target: { value: "abc-token-123" } });
    expect(screen.getByRole("button", { name: "Submit removal request" })).toBeEnabled();
  });
});
