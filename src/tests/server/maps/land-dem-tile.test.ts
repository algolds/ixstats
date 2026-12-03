/** @jest-environment node */
import { mkdtemp, mkdir, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { decodeTerrarium, encodeTerrarium } from "~/lib/maps/dem";
import { composeLandDemTile } from "~/server/modules/maps/realm-rasters.serve";

const SIZE = 256;
let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "land-dem-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** A z0 elevation tile: the left half 3,000 m under the sea, the right half 1,234.5 m up. */
async function writeTile(): Promise<void> {
  const rgb = new Uint8Array(SIZE * SIZE * 3);
  for (let i = 0; i < SIZE * SIZE; i++)
    encodeTerrarium(i % SIZE < SIZE / 2 ? -3000 : 1234.5, rgb, i * 3);
  await mkdir(path.join(dir, "0", "0"), { recursive: true });
  await writeFile(
    path.join(dir, "0", "0", "0.webp"),
    await sharp(rgb, { raw: { width: SIZE, height: SIZE, channels: 3 } })
      .webp({ lossless: true })
      .toBuffer()
  );
}

it("raises the sea floor to sea level, keeps the land exact, and keeps the tile", async () => {
  await writeTile();
  const bytes = await composeLandDemTile(dir, 0, 0, 0, false);
  const { data, info } = await sharp(bytes!).raw().toBuffer({ resolveWithObject: true });
  const heightAt = (x: number) => {
    const i = (100 * SIZE + x) * info.channels;
    return decodeTerrarium(data[i]!, data[i + 1]!, data[i + 2]!);
  };
  expect(heightAt(10)).toBe(0);
  expect(heightAt(200)).toBe(1234.5);
  expect((await stat(path.join(dir, "land", "0", "0", "0.webp"))).isFile()).toBe(true);
});

it("answers nothing for a tile the version does not have", async () => {
  expect(await composeLandDemTile(dir, 0, 0, 0, false)).toBeNull();
  expect(await composeLandDemTile(dir, 9, 0, 0, false)).toBeNull();
});
