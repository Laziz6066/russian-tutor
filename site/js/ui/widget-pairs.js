// "pairs": match each Russian word with its Uzbek meaning (letters: with their
// sound). Two columns; tap one of each. A right pair stays marked, a wrong one
// flashes garnet. Every attempt is collected, and when all pairs are found the
// attempts go in as the answer: one wrong attempt makes the exercise wrong
// (one error, however many wrong taps).

import { PAIR_SEPARATOR } from "../exercises.js";
import { h } from "./dom.js";
import { ask, exercise, fit } from "./widget-parts.js";

const FLASH_MS = 600;
const SHUFFLE_ATTEMPTS = 6;

/** "ru=uz" -> {left, right}, split at the FIRST separator only. */
export function splitPair(entry) {
  const at = entry.indexOf(PAIR_SEPARATOR);
  return { left: entry.slice(0, at), right: entry.slice(at + PAIR_SEPARATOR.length) };
}

/** A shuffled copy that is not in the original order (when there is more than one item). */
function shuffledAway(list) {
  let copy = [...list];
  for (let attempt = 0; attempt < SHUFFLE_ATTEMPTS && copy.every((item, i) => item === list[i]) && list.length > 1; attempt += 1) {
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
  }
  return copy;
}

/**
 * @param {import("../exercises.js").Exercise} ex answer: ["ru=uz", ...]
 * @param {(response: string[]) => {status: string, expected: any}} onAnswer
 * @returns {HTMLElement}
 */
export function renderPairs(ex, onAnswer) {
  const pairs = ex.answer.map(splitPair);
  const rightPairs = new Set(ex.answer);
  const attempts = [];
  const selected = { left: null, right: null };
  const done = { left: new Set(), right: new Set() };
  let locked = false;

  const buttonsBySide = { left: new Map(), right: new Map() };
  const column = (side, texts) =>
    h(
      "div",
      { class: `pairs__col pairs__col--${side}` },
      texts.map((text) => {
        const button = h("button", { class: "pair", type: "button", lang: side === "left" ? "ru" : null, style: fit(text), onclick: () => tap(side, text) }, text);
        buttonsBySide[side].set(text, button);
        return button;
      }),
    );
  const root = exercise(
    "pairs",
    ask("Juftlarni toping"),
    h("div", { class: "pairs" }, column("left", pairs.map((p) => p.left)), column("right", shuffledAway(pairs.map((p) => p.right)))),
  );

  function paint() {
    for (const [side, buttons] of Object.entries(buttonsBySide)) {
      for (const [text, button] of buttons) {
        button.classList.toggle("pair--sel", selected[side] === text);
        button.classList.toggle("pair--done", done[side].has(text));
        button.disabled = done[side].has(text);
      }
    }
  }

  function flash(left, right) {
    const bad = [buttonsBySide.left.get(left), buttonsBySide.right.get(right)];
    for (const button of bad) button.classList.add("pair--bad");
    setTimeout(() => bad.forEach((button) => button.classList.remove("pair--bad")), FLASH_MS);
  }

  function resolve() {
    const { left, right } = selected;
    attempts.push(`${left}${PAIR_SEPARATOR}${right}`);
    selected.left = null;
    selected.right = null;
    if (!rightPairs.has(attempts.at(-1))) {
      flash(left, right);
      return;
    }
    done.left.add(left);
    done.right.add(right);
    if (done.left.size === pairs.length) {
      locked = true;
      onAnswer([...attempts]);
    }
  }

  function tap(side, text) {
    if (locked || done[side].has(text)) return;
    selected[side] = selected[side] === text ? null : text;
    if (selected.left !== null && selected.right !== null) resolve();
    paint();
  }

  return root;
}
