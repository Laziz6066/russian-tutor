// Pieces shared by the exercise widgets: the instruction line, the speaker
// button, the "Tekshirish" button and the exercise wrapper.

import { speak } from "../speech.js";
import { h } from "./dom.js";
import { speakerIcon } from "./icons.js";

const SPEAKER_SIZE = 24;
const SPEAKER_SIZE_BIG = 44;

/**
 * Style for big text: `--len` is the length of its longest word, which the
 * CSS uses to shrink the font until that word fits on one line (a word is
 * never cut in the middle on a narrow phone).
 * @param {string} text
 * @returns {{"--len": number}}
 */
export function fit(text) {
  const lengths = String(text).split(/\s+/).map((word) => [...word].length);
  return { "--len": Math.max(1, ...lengths) };
}

/** The one-line instruction above an exercise. */
export const ask = (text) => h("p", { class: "ex__ask" }, text);

/**
 * Says `text` in Russian. speak() runs inside the tap handler, as iPhone
 * requires; it never throws.
 * @param {string} text
 * @param {{big?: boolean}} [options]
 */
export function speakerButton(text, { big = false } = {}) {
  return h(
    "button",
    {
      class: big ? "speaker speaker--big" : "speaker",
      type: "button",
      "aria-label": "Tinglash",
      onclick: () => {
        speak(text);
      },
    },
    speakerIcon(big ? SPEAKER_SIZE_BIG : SPEAKER_SIZE),
  );
}

/** "Tekshirish": starts disabled; the widget enables it when there is something to check. */
export const checkButton = (onclick) =>
  h("button", { class: "btn btn--primary ex__check", type: "button", disabled: true, onclick }, "Tekshirish");

/** Wrapper of one exercise; `data-type` names the exercise type. */
export const exercise = (type, ...children) => h("div", { class: `ex ex--${type}`, "data-type": type }, ...children);
