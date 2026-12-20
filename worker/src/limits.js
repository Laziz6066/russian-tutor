// Daily message quota for the whole service, kept in Workers KV.

const TASHKENT_OFFSET_MS = 5 * 60 * 60 * 1000; // UTC+5, Uzbekistan has no daylight saving time
const KEY_PREFIX = "count:";
const TWO_DAYS_SECONDS = 2 * 24 * 60 * 60;

/**
 * The calendar day in Tashkent as "YYYY-MM-DD". The Worker has no local time
 * zone, so the date is read from the UTC fields of the clock shifted by +5 h.
 * @param {Date} now
 * @returns {string}
 */
export function tashkentDay(now) {
  return new Date(now.getTime() + TASHKENT_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * Takes one message from today's quota. Returns false, and writes nothing,
 * when the day's limit is already reached.
 *
 * KV has no atomic increment, so two requests at the same instant can both
 * read the same count and the total can drift by a message or two. That is
 * accepted: there is one learner on one phone, and the limit is a cost
 * ceiling, not an exact meter. The counter is not given back when the
 * upstream call later fails, which avoids a second KV write.
 * @param {{get: (key: string) => Promise<string | null>, put: (key: string, value: string, options: {expirationTtl: number}) => Promise<void>}} kv
 * @param {Date} now
 * @param {number} limit
 * @returns {Promise<boolean>}
 */
export async function takeQuota(kv, now, limit) {
  const key = `${KEY_PREFIX}${tashkentDay(now)}`;
  const stored = Number.parseInt((await kv.get(key)) ?? "0", 10);
  const used = Number.isInteger(stored) && stored > 0 ? stored : 0;
  if (used >= limit) return false;
  await kv.put(key, String(used + 1), { expirationTtl: TWO_DAYS_SECONDS });
  return true;
}
