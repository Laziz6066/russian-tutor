import { describe, expect, test } from "vitest";
import { QuotaCounter } from "../worker/src/quota.js";
import { fakeDoContext, takeRequest } from "./quota-helpers.js";

const DAY = "2026-12-21";
const NEXT_DAY = "2026-12-22";

const newCounter = () => {
  const ctx = fakeDoContext();
  return { ctx, counter: new QuotaCounter(ctx) };
};

describe("QuotaCounter.take", () => {
  test("lets 150 through in a Tashkent day and refuses the 151st", () => {
    const { counter } = newCounter();
    for (let i = 0; i < 150; i += 1) expect(counter.take(DAY, 150)).toBe(true);
    expect(counter.take(DAY, 150)).toBe(false);
    expect(counter.take(DAY, 150)).toBe(false);
  });

  test("a new day starts again at zero and keeps only that day", () => {
    const { ctx, counter } = newCounter();
    for (let i = 0; i < 3; i += 1) counter.take(DAY, 3);
    expect(counter.take(DAY, 3)).toBe(false);

    expect(counter.take(NEXT_DAY, 3)).toBe(true);
    expect(ctx.data.size).toBe(1);
    expect([...ctx.data.values()]).toEqual([{ day: NEXT_DAY, count: 1 }]);
  });

  test("a clock that runs a little behind cannot reopen yesterday's count", () => {
    const { ctx, counter } = newCounter();
    for (let i = 0; i < 3; i += 1) counter.take(NEXT_DAY, 3);
    expect(counter.take(DAY, 3)).toBe(false);
    expect([...ctx.data.values()]).toEqual([{ day: NEXT_DAY, count: 3 }]);
  });

  test("a limit of zero lets nothing through", () => {
    expect(newCounter().counter.take(DAY, 0)).toBe(false);
  });

  test.each([
    ["a day that is not a date", ["tomorrow", 5]],
    ["a day that is not a string", [20261221, 5]],
    ["a negative limit", [DAY, -1]],
    ["a limit that is not an integer", [DAY, 1.5]],
    ["a limit that is not a number", [DAY, "5"]],
    ["a missing limit", [DAY, undefined]],
  ])("%s throws instead of letting everything through", (_name, args) => {
    expect(() => newCounter().counter.take(...args)).toThrow(TypeError);
  });
});

describe("QuotaCounter.fetch", () => {
  test("answers {allowed} as JSON", async () => {
    const { counter } = newCounter();
    expect(await (await counter.fetch(takeRequest(DAY, 1))).json()).toEqual({ allowed: true });
    expect(await (await counter.fetch(takeRequest(DAY, 1))).json()).toEqual({ allowed: false });
  });

  test("a body it cannot use rejects", async () => {
    const { counter } = newCounter();
    const bad = new Request("https://quota.internal/take", { method: "POST", body: "not json" });
    await expect(counter.fetch(bad)).rejects.toThrow();
    await expect(counter.fetch(takeRequest("nope", 5))).rejects.toThrow(TypeError);
  });

  test.each([[200, 150], [200, 5]])(
    "%s concurrent takes never let more than the limit (%s) through",
    async (requests, limit) => {
      const { counter } = newCounter();
      const answers = await Promise.all(
        Array.from({ length: requests }, async () => (await counter.fetch(takeRequest(DAY, limit))).json()),
      );
      expect(answers.filter((answer) => answer.allowed)).toHaveLength(limit);
    },
  );
});

// Why the test above is a real test: a counter that reads, then awaits, then
// writes lets many concurrent requests read the same old count. The real class
// has no await between its read and its write, so the single thread of the
// object cannot interleave two takes; this control shows the harness can tell.
describe("control: a read-await-write counter is caught by the same kind of test", () => {
  test("it lets more than the limit through", async () => {
    const data = new Map();
    const gap = () => new Promise((resolve) => setTimeout(resolve, 0));
    const storage = {
      get: async (key) => {
        await gap();
        return data.get(key);
      },
      put: async (key, value) => {
        await gap();
        data.set(key, value);
      },
    };
    const naiveTake = async (limit) => {
      const used = (await storage.get("count")) ?? 0;
      if (used >= limit) return false;
      await storage.put("count", used + 1);
      return true;
    };
    const limit = 150;
    const answers = await Promise.all(Array.from({ length: 200 }, () => naiveTake(limit)));
    expect(answers.filter(Boolean).length).toBeGreaterThan(limit);
  });
});
