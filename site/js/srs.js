// Spaced repetition (Leitner boxes). Pure functions: no DOM, no storage,
// no clock. The caller passes "today" as a local "YYYY-MM-DD" string.

import { localDay } from "./progress.js";

/**
 * @typedef {{box: number, due: string}} SrsEntry   box is 1..5, due is "YYYY-MM-DD"
 * @typedef {Object<string, SrsEntry>} SrsMap       item id -> entry
 */

/** Days until the next review for boxes 1..5. */
export const INTERVALS = [0, 1, 3, 7, 14];

const FIRST_BOX = 1;
const LAST_BOX = INTERVALS.length;

/** Plain code-unit comparison: the same order on every device and locale. */
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Adds days to a "YYYY-MM-DD" string with local-date arithmetic. Date-only
 * strings are never parsed with `new Date(string)`: that is UTC and shifts
 * the day in Tashkent.
 * @param {string} day
 * @param {number} days
 * @returns {string}
 */
function addDays(day, days) {
  const [year, month, date] = day.split("-").map(Number);
  return localDay(new Date(year, month - 1, date + days));
}

/**
 * Records one answer. A wrong answer sends the item back to box 1, due
 * today. A correct answer moves it up one box (a new item starts in box 2)
 * and schedules it INTERVALS[box - 1] days ahead.
 * @param {SrsMap} srs
 * @param {string} itemId
 * @param {boolean} correct
 * @param {string} today "YYYY-MM-DD"
 * @returns {SrsMap} a new map; the input is not changed
 */
export function recordAnswer(srs, itemId, correct, today) {
  if (!correct) {
    return { ...srs, [itemId]: { box: FIRST_BOX, due: today } };
  }
  const current = srs[itemId]?.box ?? FIRST_BOX;
  const box = Math.min(current + 1, LAST_BOX);
  return { ...srs, [itemId]: { box, due: addDays(today, INTERVALS[box - 1]) } };
}

/**
 * Ids of items due on `today` or earlier: lower boxes first, then the
 * longest overdue, then by id so the order is stable.
 * @param {SrsMap} srs
 * @param {string} today "YYYY-MM-DD"
 * @param {number} limit
 * @returns {string[]}
 */
export function dueItems(srs, today, limit) {
  if (!(limit > 0)) return [];
  return Object.entries(srs)
    .filter(([, entry]) => entry.due <= today)
    .sort(
      ([idA, a], [idB, b]) =>
        a.box - b.box || compare(a.due, b.due) || compare(idA, idB),
    )
    .slice(0, limit)
    .map(([id]) => id);
}
