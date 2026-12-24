/** The sharpest a touch device draws a map: past 2 device pixels per CSS pixel only the cost of a frame grows. */
const TOUCH_MAX_PIXEL_RATIO = 2;

/** A phone or tablet: its main pointer is a finger. */
export const isTouchScreen = (): boolean => !!window.matchMedia?.("(pointer: coarse)").matches;

/**
 * A map's `pixelRatio` option. Phones have 3× screens and small GPUs, and drawing at 2× fills less than half the
 * pixels. Elsewhere undefined, so MapLibre follows the screen as the window moves or zooms.
 */
export function mapPixelRatio(): number | undefined {
  if (!isTouchScreen()) return undefined;
  return Math.min(window.devicePixelRatio || 1, TOUCH_MAX_PIXEL_RATIO);
}
