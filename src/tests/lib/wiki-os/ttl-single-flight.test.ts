/** @jest-environment node */
import { ttlSingleFlight } from "~/lib/wiki-os/services/ttl-single-flight";

function counted() {
  let clock = 1_000;
  const calls: string[] = [];
  const compute = async (key: string) => {
    calls.push(key);
    return `${key}:${calls.length}`;
  };
  const read = ttlSingleFlight(compute, { ttlMs: 60_000, maxEntries: 2, now: () => clock });
  return { read, calls, advance: (ms: number) => (clock += ms) };
}

describe("ttlSingleFlight", () => {
  it("answers a second call within the TTL from the first, with one computation", async () => {
    const { read, calls, advance } = counted();
    const first = await read("a");
    advance(59_000);
    expect(await read("a")).toBe(first);
    expect(calls).toEqual(["a"]);
  });

  it("computes again once the TTL has passed", async () => {
    const { read, calls, advance } = counted();
    await read("a");
    advance(60_000);
    expect(await read("a")).toBe("a:2");
    expect(calls).toEqual(["a", "a"]);
  });

  it("shares one computation between calls that arrive while it runs", async () => {
    let release: (value: string) => void = () => undefined;
    let runs = 0;
    const read = ttlSingleFlight(
      () => {
        runs += 1;
        return new Promise<string>((resolve) => (release = resolve));
      },
      { ttlMs: 60_000, maxEntries: 10 }
    );

    const all = Promise.all([read("a"), read("a"), read("a")]);
    release("done");

    expect(await all).toEqual(["done", "done", "done"]);
    expect(runs).toBe(1);
  });

  it("keys entries apart and drops the oldest past the cap", async () => {
    const { read, calls } = counted();
    await read("a");
    await read("b");
    await read("c");
    await read("b");
    await read("a");
    expect(calls).toEqual(["a", "b", "c", "a"]);
  });

  it("does not keep a failed computation", async () => {
    let fail = true;
    const read = ttlSingleFlight(
      async () => {
        if (fail) throw new Error("down");
        return "ok";
      },
      { ttlMs: 60_000, maxEntries: 10 }
    );

    await expect(read("a")).rejects.toThrow("down");
    fail = false;
    expect(await read("a")).toBe("ok");
  });
});
