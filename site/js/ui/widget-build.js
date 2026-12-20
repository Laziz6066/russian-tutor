// "build": put the words of a Russian sentence in order. Tap a word in the bank
// to move it to the line; tap a word on the line to take it back. "Tekshirish"
// is enabled once every word is placed.

import { h } from "./dom.js";
import { ask, checkButton, exercise, fit } from "./widget-parts.js";

/**
 * @param {import("../exercises.js").Exercise} ex prompt: the Uzbek sentence; options: the shuffled words
 * @param {(response: string[]) => {status: string, expected: any}} onAnswer
 * @returns {HTMLElement}
 */
export function renderBuild(ex, onAnswer) {
  // Tokens have ids: the same word may be in the sentence twice.
  const tokens = ex.options.map((word, id) => ({ id, word }));
  let placed = [];
  let locked = false;
  const line = h("div", { class: "build__line", role: "group", "aria-label": "Sizning gapingiz" });
  const bank = h("div", { class: "build__bank", role: "group", "aria-label": "So'zlar" });
  const check = checkButton(() => submit());
  const root = exercise("build", ask("Rus tilida gap tuzing"), h("p", { class: "ex__prompt ex__prompt--sentence", style: fit(ex.prompt) }, ex.prompt), line, bank, check);

  const tokenButton = (token) =>
    h("button", { class: "tok", type: "button", lang: "ru", disabled: locked, onclick: () => toggle(token.id) }, token.word);

  function paint() {
    line.replaceChildren(...placed.map((id) => tokenButton(tokens[id])));
    bank.replaceChildren(...tokens.filter((token) => !placed.includes(token.id)).map(tokenButton));
    check.disabled = locked || placed.length !== tokens.length;
  }

  function toggle(id) {
    if (locked) return;
    placed = placed.includes(id) ? placed.filter((other) => other !== id) : [...placed, id];
    paint();
  }

  function submit() {
    if (locked || placed.length !== tokens.length) return;
    locked = true;
    const result = onAnswer(placed.map((id) => tokens[id].word));
    line.classList.add(result.status === "correct" ? "build__line--right" : "build__line--wrong");
    paint();
  }

  paint();
  return root;
}
