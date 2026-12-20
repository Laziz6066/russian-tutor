// The panel under an exercise after the answer: turquoise "To'g'ri!" or
// garnet "Xato" with the right answer, the item's note, and "Davom etish".

import { h } from "./dom.js";
import { checkIcon, closeIcon } from "./icons.js";
import { splitPair } from "./widget-pairs.js";

/** Exercises whose answer is Russian text. */
const RUSSIAN_ANSWER = new Set(["type", "build", "choice-uz-ru"]);

/** A held Enter repeats keydown on a focused button, and each repeat would press it: one press only. */
function ignoreHeldKey(event) {
  if (event.repeat) event.preventDefault();
}

function expectedView(ex, expected) {
  if (ex.type === "pairs") {
    return h(
      "ul",
      { class: "verdict__pairs" },
      expected.map((entry) => {
        const { left, right } = splitPair(entry);
        return h("li", {}, h("span", { lang: "ru" }, left), " — ", right);
      }),
    );
  }
  const text = Array.isArray(expected) ? expected.join(" ") : expected;
  return h("p", { class: "verdict__answer", lang: RUSSIAN_ANSWER.has(ex.type) ? "ru" : null }, text);
}

/**
 * @param {{ex: import("../exercises.js").Exercise, result: {status: string, expected: any}, note?: string, onContinue: () => void}} options
 * @returns {HTMLElement}
 */
export function verdictPanel({ ex, result, note, onContinue }) {
  const right = result.status === "correct";
  return h(
    "section",
    { class: `verdict verdict--${right ? "right" : "wrong"}`, role: "status" },
    h("p", { class: "verdict__head" }, right ? checkIcon(26) : closeIcon(26), right ? "To'g'ri!" : "Xato"),
    right ? null : h("p", { class: "verdict__label" }, "To'g'ri javob:"),
    right ? null : expectedView(ex, result.expected),
    note ? h("p", { class: "verdict__note" }, note) : null,
    h("button", { class: "btn btn--primary verdict__next", type: "button", "data-focus": "", onclick: onContinue, onkeydown: ignoreHeldKey }, "Davom etish"),
  );
}
