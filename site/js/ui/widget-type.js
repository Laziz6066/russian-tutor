// "type": Uzbek word -> type the Russian. The answer is shown in a read-only
// line, not in a text field, so the phone's own keyboard never opens; the
// letters come from the on-screen Cyrillic keyboard (or a physical keyboard).
// Latin letters are a hint, not a mistake: the session answers `hint`, the
// text stays editable, and the right answer is never shown.

import { h } from "./dom.js";
import { createCyrillicKeyboard, listenToPhysicalKeys, releaseKeys, setKeyboardEnabled } from "./keyboard.js";
import { ask, checkButton, exercise, fit } from "./widget-parts.js";

/** Shown when Latin letters were typed; the exact text is part of the spec. */
export const HINT_TEXT = "Rus harflarida yozing";
const MAX_LENGTH = 24;

/**
 * @param {import("../exercises.js").Exercise} ex
 * @param {(response: string) => {status: string, expected: any}} onAnswer
 * @returns {HTMLElement}
 */
export function renderType(ex, onAnswer) {
  let text = "";
  let locked = false;
  const line = h("div", {
    class: "typed",
    role: "textbox",
    "aria-readonly": "true",
    "aria-live": "polite",
    "aria-label": "Javobingiz",
    lang: "ru",
    "data-placeholder": "Bu yerga yozing",
  });
  const hint = h("p", { class: "typed__hint", role: "status" });
  const check = checkButton(() => submit());
  const keyboard = createCyrillicKeyboard((key) => press(key));
  const root = exercise("type", ask("Ruschasini yozing"), h("p", { class: "ex__prompt ex__prompt--word", style: fit(ex.prompt) }, ex.prompt), line, hint, keyboard, check);

  function edit(next) {
    text = next;
    hint.textContent = "";
    line.classList.remove("typed--hint");
    line.textContent = text;
    check.disabled = text.trim() === "";
  }

  function submit() {
    if (locked || text.trim() === "") return;
    const result = onAnswer(text);
    if (result.status === "hint") {
      hint.textContent = HINT_TEXT;
      line.classList.add("typed--hint");
      return;
    }
    locked = true;
    releaseKeys(root);
    setKeyboardEnabled(keyboard, false);
    check.disabled = true;
    line.classList.add(result.status === "correct" ? "typed--right" : "typed--wrong");
  }

  /** @returns {boolean} true when the key was used */
  function press(key) {
    if (locked) return false;
    if (key === "Enter") submit();
    else if (key === "Backspace") edit(text.slice(0, -1));
    else if (text.length < MAX_LENGTH) edit(text + key);
    return true;
  }

  listenToPhysicalKeys(root, press);
  return root;
}
