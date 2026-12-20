// The last screen of a lesson or review: stars (lessons only), how many were
// right, the XP gained and the current streak.

import { h } from "./dom.js";
import { starIcon } from "./icons.js";

const STARS_PER_LESSON = 3;

/**
 * @typedef {Object} Summary
 * @property {number|null} stars   stars of this play-through; null for a review
 * @property {number} xp           XP gained
 * @property {number} streak       days in a row, now
 * @property {number} correct
 * @property {number} total
 */

/**
 * @param {Summary} summary
 * @param {() => void} onBack
 * @returns {HTMLElement}
 */
export function endView(summary, onBack) {
  const lesson = summary.stars !== null;
  return h(
    "div",
    { class: "end" },
    h("h1", { class: "end__title", tabindex: -1, "data-focus": "" }, lesson ? "Dars tugadi!" : "Takrorlash tugadi!"),
    lesson ? starRow(summary.stars) : null,
    h("p", { class: "end__count" }, `${summary.correct} / ${summary.total} to'g'ri`),
    h(
      "div",
      { class: "end__stats" },
      stat("xp", `+${summary.xp}`, "XP"),
      stat("streak", String(summary.streak), "kun ketma-ket"),
    ),
    h("button", { class: "btn btn--primary end__back", type: "button", onclick: onBack }, "Xaritaga qaytish"),
  );
}

function starRow(stars) {
  return h(
    "div",
    { class: "end__stars", role: "img", "aria-label": `${stars} / ${STARS_PER_LESSON} yulduz` },
    Array.from({ length: STARS_PER_LESSON }, (_, i) => h("span", { class: "end__star", style: { "--i": i } }, starIcon(64, i < stars))),
  );
}

function stat(kind, value, unit) {
  return h("div", { class: `stat stat--${kind}` }, h("strong", { class: "stat__value" }, value), h("span", { class: "stat__unit" }, unit));
}
