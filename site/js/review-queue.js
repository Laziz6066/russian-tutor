// What is due for review, as item objects. Pure: no DOM, no storage, no clock
// ("today" is passed in). Used by the Takrorlash screen, by the map dock
// (the count) and by lessons (up to 3 review exercises).

import { itemIndex } from "./content.js";
import { dueItems } from "./srs.js";

/** @typedef {import("./content.js").Item} Item */

/**
 * Due items, weakest box first (the order of dueItems), as item objects. An
 * id that no loaded level contains is dropped (the course changed, or its
 * level failed to load) and does not use up a place of `limit`.
 * @param {import("./progress.js").ProgressState} state
 * @param {{lessons: {items: Item[]}[]}[]} levels
 * @param {string} today "YYYY-MM-DD"
 * @param {number} limit
 * @returns {Item[]}
 */
export function reviewQueue(state, levels, today, limit) {
  if (!(limit > 0)) return [];
  const index = itemIndex(levels);
  const allDue = dueItems(state.srs, today, Object.keys(state.srs).length);
  return allDue
    .map((id) => index.get(id))
    .filter((item) => item !== undefined)
    .slice(0, limit);
}

/**
 * Items to take wrong options from when drilling `items`: every item of the
 * levels they belong to (a level she has played, so it is approved).
 * @param {Item[]} items
 * @param {{lessons: {items: Item[]}[]}[]} levels
 * @returns {Item[]}
 */
export function reviewPool(items, levels) {
  const wanted = new Set(items.map((item) => item.id));
  return levels
    .filter((level) => level.lessons.some((lesson) => lesson.items.some((item) => wanted.has(item.id))))
    .flatMap((level) => level.lessons.flatMap((lesson) => lesson.items));
}
