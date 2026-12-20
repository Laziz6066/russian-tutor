// The daily message counter for the whole service: a SQLite-backed Durable
// Object. There is exactly one instance (the Worker asks for it by the name
// "daily"), so every request in the world is counted in one place.
//
// Why a Durable Object and not KV: KV is eventually consistent (a write can
// take up to 60 seconds to be visible in other locations), so a count that is
// read and written back can be overwritten with an older number and the
// limit would not hold. A Durable Object runs one request at a time on one
// thread, and `take` has no `await` between reading and writing the count
// (the SQLite KV API of the object is synchronous), so no two takes can
// interleave. The count is exact, not approximate.
//
// Only the current day is stored, in one key, so storage stays a few bytes.

const COUNT_KEY = "daily-count";
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export class QuotaCounter {
  /** @param {{storage: {kv: {get: (key: string) => unknown, put: (key: string, value: unknown) => void}}}} ctx */
  constructor(ctx) {
    this.ctx = ctx;
  }

  /**
   * Takes one message from the day's quota.
   * @param {string} day Tashkent day, "YYYY-MM-DD"
   * @param {number} limit messages allowed per day
   * @returns {boolean} false, and nothing is written, when the day's limit is used up
   */
  take(day, limit) {
    if (typeof day !== "string" || !DAY_PATTERN.test(day) || !Number.isInteger(limit) || limit < 0) {
      throw new TypeError("bad quota arguments");
    }
    const { kv } = this.ctx.storage;
    const stored = kv.get(COUNT_KEY);
    // Clocks of two Worker machines can differ by a moment around midnight: a
    // request that is a little behind counts against the newer day, it never
    // reopens the older one.
    const current = stored && stored.day > day ? stored.day : day;
    const used = stored && stored.day === current && Number.isInteger(stored.count) ? stored.count : 0;
    if (used >= limit) return false;
    kv.put(COUNT_KEY, { day: current, count: used + 1 });
    return true;
  }

  /** The Worker calls this with POST {day, limit} and gets {allowed: boolean}. */
  async fetch(request) {
    const { day, limit } = await request.json();
    return Response.json({ allowed: this.take(day, limit) });
  }
}
