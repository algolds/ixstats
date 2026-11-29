/** @jest-environment node */
/**
 * The pure helpers of the terrain scripts (scripts/realms/synthesize-terrain.ts, apply-terrain.ts): their arguments
 * and the checks apply-terrain.ts makes on an uploaded grid file before it writes anything.
 */
import { DEM_GRID_WIDTH } from "~/lib/maps/dem";
import { encodeTerrainFile } from "~/server/modules/maps/realm-terrain-store";
import {
  checkTerrainUpload,
  parseTerrainArgs,
  terrainFileName,
} from "../../../scripts/realms/terrain-script-args";

describe("parseTerrainArgs", () => {
  it("reads the synthesis flags", () => {
    expect(
      parseTerrainArgs(
        ["--realm", "r1", "--out", "tmp/x", "--seed", "42", "--coarse", "1024", "--fine", "4096"],
        ["out", "seed", "coarse", "fine"]
      )
    ).toEqual({ realm: "r1", out: "tmp/x", seed: 42, coarse: 1024, fine: 4096, dryRun: false });
  });

  it("reads the apply flags", () => {
    expect(
      parseTerrainArgs(["--realm", "r1", "--file", "a/b.f32.gz", "--dry-run"], ["file", "dry-run"])
    ).toEqual({ realm: "r1", file: "a/b.f32.gz", dryRun: true });
  });

  it("needs --realm", () => {
    expect(() => parseTerrainArgs(["--seed", "1"], ["seed"])).toThrow("missing --realm");
  });

  it("refuses an unknown flag, and a flag the script does not take", () => {
    expect(() => parseTerrainArgs(["--realm", "r", "--bogus", "1"], ["seed"])).toThrow(
      "unknown flag --bogus"
    );
    expect(() => parseTerrainArgs(["--realm", "r", "--file", "x"], ["seed"])).toThrow(
      "unknown flag --file"
    );
    expect(() => parseTerrainArgs(["--realm", "r", "stray"], ["seed"])).toThrow(
      "unexpected argument stray"
    );
  });

  it("needs a value after a flag that takes one", () => {
    expect(() => parseTerrainArgs(["--realm"], [])).toThrow("--realm needs a value");
    expect(() =>
      parseTerrainArgs(["--realm", "r", "--seed", "--coarse"], ["seed", "coarse"])
    ).toThrow("--seed needs a value");
  });

  it("reads numbers as whole numbers and widths as even", () => {
    expect(() => parseTerrainArgs(["--realm", "r", "--seed", "1.5"], ["seed"])).toThrow(
      "--seed must be a whole number"
    );
    expect(() => parseTerrainArgs(["--realm", "r", "--seed", "abc"], ["seed"])).toThrow(
      "--seed must be a whole number"
    );
    expect(() => parseTerrainArgs(["--realm", "r", "--fine", "0"], ["fine"])).toThrow(
      "--fine must be a positive even number"
    );
    expect(() => parseTerrainArgs(["--realm", "r", "--coarse", "1001"], ["coarse"])).toThrow(
      "--coarse must be a positive even number"
    );
  });
});

describe("checkTerrainUpload", () => {
  const FINGERPRINT = "0123456789abcdef";
  const grid = { width: 4, height: 2, metres: new Float32Array([0, 1, 2, 3, 4, 5, 6, 7]) };
  const bytes = encodeTerrainFile(grid);
  const name = terrainFileName("r1", FINGERPRINT);
  const check = (over: Partial<Parameters<typeof checkTerrainUpload>[0]> = {}) =>
    checkTerrainUpload({
      realmId: "r1",
      fileName: `data/terrain-synthesis/${name}`,
      bytes,
      currentFingerprint: FINGERPRINT,
      demWidth: 4,
      ...over,
    });

  it("names its file by realm and fingerprint", () => {
    expect(name).toBe("r1-0123456789abcdef.f32.gz");
  });

  it("accepts a file made from the bands the realm has now", () => {
    const result = check();
    expect(result).toEqual({ ok: true, fingerprint: FINGERPRINT, grid });
  });

  it("refuses a file made from other bands, naming the rerun", () => {
    const result = check({ currentFingerprint: "fedcba9876543210" });
    expect(result).toEqual({
      ok: false,
      reason:
        "the bands changed since this grid was made; rerun the synthesis on a fresh copy" +
        " (file 0123456789abcdef, realm now fedcba9876543210)",
    });
  });

  it("refuses a bad file with the decoder's message", () => {
    const result = check({ bytes: new Uint8Array([1, 2, 3, 4]) });
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.reason).toMatch(/^Terrain file is truncated or corrupt/);
  });

  it("reports the decoder's message for a truncated file even when its fingerprint is stale", () => {
    const result = check({
      bytes: bytes.slice(0, 20),
      currentFingerprint: "fedcba9876543210",
    });
    expect(result.ok === false && result.reason).toMatch(/^Terrain file is truncated or corrupt/);
  });

  it("refuses a grid that is not twice as wide as it is high", () => {
    const square = encodeTerrainFile({ width: 2, height: 2, metres: new Float32Array(4) });
    const result = check({ bytes: square });
    expect(result.ok === false && result.reason).toMatch(/2:1/);
  });

  it("refuses a 2:1 grid that is not the DEM's width, naming both, so nothing is stored or deleted", () => {
    const wide = encodeTerrainFile({ width: 8, height: 4, metres: new Float32Array(32) });
    const result = check({ bytes: wide });
    expect(result).toEqual({
      ok: false,
      reason: "the grid is 8×4, the DEM grid is 4×2: synthesize it with --fine 4",
    });
  });

  it("checks against the DEM grid width of the app unless told another", () => {
    expect(DEM_GRID_WIDTH).toBe(8192);
    const result = checkTerrainUpload({
      realmId: "r1",
      fileName: name,
      bytes,
      currentFingerprint: FINGERPRINT,
    });
    expect(result.ok === false && result.reason).toMatch(/4×2.*8192×4096/);
  });

  it("refuses a name that is not <realm>-<fingerprint>.f32.gz, and another realm's file", () => {
    expect(check({ fileName: "grid.f32.gz" })).toMatchObject({ ok: false });
    const other = check({ fileName: terrainFileName("r2", FINGERPRINT) });
    expect(other.ok === false && other.reason).toMatch(/realm r2/);
  });
});
