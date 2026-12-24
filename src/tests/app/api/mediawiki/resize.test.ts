/** @jest-environment node */
/** The media proxies send a phone a picture near the size it shows, never a multi-megabyte original. */
import sharp from "sharp";
import { imageOnlyResponse } from "~/app/api/mediawiki/_media-response";
import { shrinkImage } from "~/app/api/mediawiki/_resize";
import { proxyCardArtwork } from "~/lib/cards/ns-image-proxy";

let photo: Uint8Array;

beforeAll(async () => {
  // Noise, so the file is large like a photo
  const raw = Buffer.alloc(1500 * 1000 * 3);
  for (let i = 0; i < raw.length; i++) raw[i] = (i * 7919) % 251;
  photo = await sharp(raw, { raw: { width: 1500, height: 1000, channels: 3 } })
    .jpeg({ quality: 95 })
    .toBuffer();
});

it.each([
  [600, 640],
  [640, 640],
  [90, 160],
])("asked for %d pixels, a photo is sent as a %d-pixel WebP", async (asked, made) => {
  const small = await shrinkImage(photo, "image/jpeg", asked);
  expect(await sharp(small!).metadata()).toMatchObject({ format: "webp", width: made });
});

it.each<[string, () => [Uint8Array, string, number | undefined]]>([
  ["no width was asked for", () => [photo, "image/jpeg", undefined]],
  ["more than the widest copy was asked for", () => [photo, "image/jpeg", 4000]],
  ["it is a GIF, which may move", () => [photo, "image/gif", 320]],
  ["it is small already", () => [photo.slice(0, 1000), "image/jpeg", 320]],
])("sends the original when %s", async (_why, args) => {
  expect(await shrinkImage(...args())).toBeNull();
});

it("sends the original when the picture does not decode", async () => {
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  expect(await shrinkImage(new Uint8Array(100_000), "image/png", 320)).toBeNull();
  expect(warn).toHaveBeenCalled();
  warn.mockRestore();
});

it("the proxies' response says what it sends", async () => {
  const upstream = () =>
    new Response(new Uint8Array(photo), { headers: { "content-type": "image/jpeg" } });
  const request = { headers: new Headers() };
  const full = await imageOnlyResponse(upstream(), request);
  const small = await imageOnlyResponse(upstream(), { ...request, width: 320 });
  expect(full.headers.get("content-type")).toBe("image/jpeg");
  expect(small.headers.get("content-type")).toBe("image/webp");
  expect((await small.arrayBuffer()).byteLength).toBeLessThan(
    (await full.arrayBuffer()).byteLength
  );
});

it("artwork asks IxWiki's proxy for a width, and leaves other addresses alone", () => {
  const file = "/api/mediawiki/ixwiki/images/a/ab/Foo.png";
  expect(proxyCardArtwork("https://ixwiki.com/images/a/ab/Foo.png", 320)).toBe(`${file}?width=320`);
  expect(proxyCardArtwork("https://ixwiki.com/images/a/ab/Foo.png")).toBe(file);
  expect(proxyCardArtwork("/images/cards/x.png", 320)).toBe("/images/cards/x.png");
});
