// What is due for review, as item objects. Pure: no DOM, no storage, no clock
// ("today" is passed in). reviewQueue feeds the review exercises inside a
// lesson (up to 3); drillQueue (only what review mode can build) feeds the
// Takrorlash screen and the count on the map dock.

import { itemIndex } from "./content.js";
import { buildReviewDrill } from "./exercises.js";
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

/**
 * Can review mode make an exercise for `item`? The rule is buildReviewDrill's
 * own: a letter needs its sound, and every item needs a second option, which
 * the other items of its level can give. The outcome does not depend on the
 * random source (only on how many options exist), so a fixed one is used.
 * @param {Item} item
 * @param {{lessons: {items: Item[]}[]}[]} levels
 * @returns {boolean}
 */
export function isDrillable(item, levels) {
  return buildReviewDrill([item], { poolItems: reviewPool([item], levels), rng: () => 0 }).length > 0;
}

/**
 * The due items a review can really play: like reviewQueue, but an item that
 * review mode would drop is left out and does not use up a place of `limit`.
 * The Takrorlash button counts this, and a review plays it, so the number on
 * the button is never more than what opens.
 * @param {import("./progress.js").ProgressState} state
 * @param {{lessons: {items: Item[]}[]}[]} levels
 * @param {string} today "YYYY-MM-DD"
 * @param {number} limit
 * @returns {Item[]}
 */
export function drillQueue(state, levels, today, limit) {
  if (!(limit > 0)) return [];
  return reviewQueue(state, levels, today, Infinity)
    .filter((item) => isDrillable(item, levels))
    .slice(0, limit);
}
