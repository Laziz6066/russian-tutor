// Shared test helpers for the quota counter (a SQLite-backed Durable Object).

import { QuotaCounter } from "../worker/src/quota.js";

/**
 * A fake Durable Object context with the synchronous KV API of SQLite-backed
 * objects (`ctx.storage.kv.get/put/delete`). `data` is the backing Map.
 */
export function fakeDoContext() {
  const data = new Map();
  return {
    data,
    storage: {
      kv: {
        get: (key) => data.get(key),
        put: (key, value) => {
          data.set(key, value);
        },
        delete: (key) => data.delete(key),
      },
    },
  };
}

/** A Request the way the Worker sends it to the counter. */
export function takeRequest(day, limit) {
  return new Request("https://quota.internal/take", {
    method: "POST",
    body: JSON.stringify({ day, limit }),
  });
}

/**
 * A fake `env.QUOTA` namespace backed by a real QuotaCounter over fake
 * storage. `takes` records every `take` the Worker asked for, `names` every
 * `idFromName` argument. `prefill(day, n)` makes today's count n.
 */
export function fakeQuotaNamespace() {
  const ctx = fakeDoContext();
  const counter = new QuotaCounter(ctx);
  const takes = [];
  const names = [];
  return {
    ctx,
    takes,
    names,
    prefill: (day, count) => {
      for (let i = 0; i < count; i += 1) counter.take(day, count + 1);
    },
    idFromName: (name) => {
      names.push(name);
      return `id:${name}`;
    },
    get: () => ({
      fetch: async (url, init) => {
        takes.push(JSON.parse(init.body));
        return counter.fetch(new Request(url, init));
      },
    }),
  };
}
