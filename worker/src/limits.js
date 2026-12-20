// Day boundary for the daily message quota. The count itself lives in the
// QuotaCounter Durable Object (quota.js).

const TASHKENT_OFFSET_MS = 5 * 60 * 60 * 1000; // UTC+5, Uzbekistan has no daylight saving time

/**
 * The calendar day in Tashkent as "YYYY-MM-DD". The Worker has no local time
 * zone, so the date is read from the UTC fields of the clock shifted by +5 h.
 * @param {Date} now
 * @returns {string}
 */
export function tashkentDay(now) {
  return new Date(now.getTime() + TASHKENT_OFFSET_MS).toISOString().slice(0, 10);
}
