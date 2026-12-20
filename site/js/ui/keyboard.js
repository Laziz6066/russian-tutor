// On-screen Russian keyboard for the typing exercise, and the physical-keyboard
// bridge for desktop. The page has no text field: the phone's own keyboard
// never opens, so the learner always types Cyrillic. The letters are in
// alphabet order (she is learning the alphabet), 8-9 keys per row so each key
// is wide enough to tap on a 320-360 px screen.
//
// Keys are reported as `event.key` style strings: a lower-case letter, " ",
// "Backspace" (and "Enter" from a physical keyboard).

import { h } from "./dom.js";

/** The 33 letters, 4 rows. */
export const KEYBOARD_ROWS = ["абвгдеёжз", "ийклмноп", "рстуфхцч", "шщъыьэюя"];

const SPACE_LABEL = "Probel";
const BACKSPACE_LABEL = "O'chirish";
const LETTER_KEY = /^[\p{Script=Cyrillic}\p{Script=Latin}]$/u;
const NAMED_KEYS = new Set([" ", "Backspace", "Enter"]);

/** The `stop` of every exercise element that is listening, for releaseKeys. */
const stops = new WeakMap();

const letterKey = (letter, onKey) =>
  h("button", { class: "kbd__key", type: "button", lang: "ru", onclick: () => onKey(letter) }, letter);

/**
 * @param {(key: string) => void} onKey a letter, " " or "Backspace"
 * @returns {HTMLElement}
 */
export function createCyrillicKeyboard(onKey) {
  const rows = KEYBOARD_ROWS.map((row) => h("div", { class: "kbd__row" }, [...row].map((letter) => letterKey(letter, onKey))));
  const controls = h(
    "div",
    { class: "kbd__row" },
    h("button", { class: "kbd__key kbd__key--space", type: "button", onclick: () => onKey(" ") }, SPACE_LABEL),
    h("button", { class: "kbd__key kbd__key--back", type: "button", "aria-label": BACKSPACE_LABEL, onclick: () => onKey("Backspace") }, "⌫"),
  );
  return h("div", { class: KEYBOARD_CLASS, role: "group", "aria-label": "Rus klaviaturasi" }, ...rows, controls);
}

/**
 * Locks or unlocks every key (after an answer the exercise is closed).
 * @param {HTMLElement} keyboard from createCyrillicKeyboard
 * @param {boolean} enabled
 */
export function setKeyboardEnabled(keyboard, enabled) {
  for (const button of keyboard.querySelectorAll("button")) button.disabled = !enabled;
}

/** Controls that react to Enter and Space themselves. */
const CONTROLS = "button, a[href], input, textarea, select, summary, [role='button']";
const KEYBOARD_CLASS = "kbd";

/**
 * Is Enter or Space meant for a focused control other than the on-screen keys
 * (Chiqish, Tekshirish, ...)? Then the control presses itself and the
 * exercise must not also take the key. An on-screen key keeps the exercise's
 * Enter: after a mouse click on it, Enter should check the answer, not type
 * the same letter again.
 */
function belongsToControl(target) {
  if (!(target instanceof Element)) return false;
  const control = target.closest(CONTROLS);
  return control !== null && control.closest(`.${KEYBOARD_CLASS}`) === null;
}

/** The key to pass on for a keydown event, or null if the screen has no use for it. */
function keyFor(event) {
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
  if (LETTER_KEY.test(event.key)) return event.key.toLowerCase();
  return NAMED_KEYS.has(event.key) ? event.key : null;
}

/**
 * Lets a physical keyboard type into the exercise (desktop and tablets).
 * Latin letters are passed on too: the exercise answers them with the
 * "write in Russian letters" hint. `onKey` returns true when it used the key;
 * only then the browser's own action (page scroll on space) is cancelled.
 *
 * The listener sits on `document`. The exercise ends it itself (`stop`, or
 * `releaseKeys(owner)` from the screen that shows it) as soon as it locks or
 * the lesson is left. As a safety net it also removes itself on the first key
 * after `owner` has left the page: a phone without a hardware keyboard never
 * sends that key, so this alone would keep the exercise in memory.
 * @param {Element} owner the exercise element; the listener lives while it is on the page
 * @param {(key: string) => boolean} onKey
 * @returns {() => void} stop listening now
 */
export function listenToPhysicalKeys(owner, onKey) {
  const stop = () => {
    document.removeEventListener("keydown", listener);
    stops.delete(owner);
  };
  function listener(event) {
    if (!owner.isConnected) {
      stop();
      return;
    }
    const key = keyFor(event);
    if (key === null) return;
    if ((key === "Enter" || key === " ") && belongsToControl(event.target)) return;
    if (event.repeat && key === "Enter") {
      // A held Enter must not check twice, nor press a focused key again and again.
      event.preventDefault();
      return;
    }
    if (onKey(key)) event.preventDefault();
  }
  document.addEventListener("keydown", listener);
  stops.set(owner, stop);
  return stop;
}

/**
 * Stops the physical-key listener of `owner` (an exercise element) now. Does
 * nothing if it has none or already stopped.
 * @param {Element|null} owner
 */
export function releaseKeys(owner) {
  if (owner) stops.get(owner)?.();
}
