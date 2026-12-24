/** The widths a picture is made in: a request gets the first one at least as wide, so caches hold few copies. */
const WIDTHS = [160, 320, 640, 960, 1280] as const;
/** Below this the original is sent as it is: it costs a phone little, and small SVG flags stay sharp. */
const MIN_BYTES = 60 * 1024;
/** A picture past this many pixels is not decoded. */
const MAX_PIXELS = 120_000_000;
const RESIZABLE = new Set(["image/jpeg", "image/png", "image/webp", "image/svg+xml"]);

/**
 * `body` shrunk to `width` as WebP, or null to send the original: too wide a request, a type that is not resized
 * (a GIF may move), a picture already small, one that would grow, or one that does not decode.
 */
export async function shrinkImage(
  body: Uint8Array,
  contentType: string,
  width: number | undefined
): Promise<Uint8Array<ArrayBuffer> | null> {
  const target = width ? WIDTHS.find((w) => w >= width) : undefined;
  if (!target || body.byteLength < MIN_BYTES || !RESIZABLE.has(contentType)) return null;
  try {
    const sharp = (await import("sharp")).default;
    const data = await sharp(body, {
      limitInputPixels: MAX_PIXELS,
      sequentialRead: true,
    })
      .rotate()
      .resize({ width: target, withoutEnlargement: true })
      .webp({ quality: 78 })
      .toBuffer();
    return data.byteLength < body.byteLength ? new Uint8Array(data) : null;
  } catch (error) {
    console.warn("[MediaWiki Proxy] A picture was not resized:", error);
    return null;
  }
}
