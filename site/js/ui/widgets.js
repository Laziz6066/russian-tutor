// One renderer per exercise type: render<Type>(exercise, onAnswer) -> Element.
//
// `onAnswer(response)` grades the answer (the lesson session) and returns
// {status: "correct"|"wrong"|"hint", expected}. A widget locks itself after a
// right or wrong answer: buttons are disabled after the first tap, so the
// session is never asked twice. Only `type` can get a "hint" back (Latin
// letters); it stays open then. The widget only colours its own buttons; the
// explanation and "Davom etish" belong to the lesson screen.
//
// The choice family (letter-sound, read, choice-ru-uz, choice-uz-ru, listen)
// is built here; type, pairs and build have their own files.

import { h } from "./dom.js";
import { ask, exercise, fit, speakerButton } from "./widget-parts.js";
import { renderBuild } from "./widget-build.js";
import { renderPairs } from "./widget-pairs.js";
import { HINT_TEXT, renderType } from "./widget-type.js";

export { HINT_TEXT, renderBuild, renderPairs, renderType };

/**
 * ask: instruction. promptClass/promptLang: how the prompt looks (none for
 * `listen`: the speaker is the prompt). optionLang: options in Russian.
 */
const CHOICES = {
  "letter-sound": { ask: "Bu harf qanday o'qiladi?", promptClass: "ex__prompt--letter", promptLang: "ru" },
  read: { ask: "Bu so'z qanday o'qiladi?", promptClass: "ex__prompt--word", promptLang: "ru" },
  "choice-ru-uz": { ask: "Bu so'z nima degani?", promptClass: "ex__prompt--word", promptLang: "ru" },
  "choice-uz-ru": { ask: "Ruschasini toping", promptClass: "ex__prompt--word", optionLang: "ru" },
  listen: { ask: "Tinglang va ma'nosini toping" },
};

function stage(ex, spec) {
  if (spec.promptClass === undefined) return h("div", { class: "ex__stage" }, ex.speak ? speakerButton(ex.speak, { big: true }) : null);
  return h(
    "div",
    { class: "ex__stage" },
    h("p", { class: `ex__prompt ${spec.promptClass}`, lang: spec.promptLang, style: fit(ex.prompt) }, ex.prompt),
    ex.speak ? speakerButton(ex.speak) : null,
  );
}

/** Right answer turquoise, a wrong tap garnet, everything else dimmed. */
function mark(buttons, pickedIndex, expectedIndex) {
  buttons.forEach((button, i) => {
    button.disabled = true;
    if (i === expectedIndex) button.classList.add("opt--right");
    else if (i === pickedIndex) button.classList.add("opt--wrong");
    else button.classList.add("opt--dim");
  });
}

function renderChoice(type, ex, onAnswer) {
  const spec = CHOICES[type];
  let answered = false;
  const buttons = ex.options.map((option, i) =>
    h("button", { class: "opt", type: "button", lang: spec.optionLang, onclick: () => pick(i) }, option),
  );

  function pick(index) {
    if (answered) return;
    answered = true;
    for (const button of buttons) button.disabled = true;
    const result = onAnswer(ex.options[index]);
    mark(buttons, index, ex.options.indexOf(result.expected));
  }

  return exercise(type, ask(spec.ask), stage(ex, spec), h("div", { class: "opts", role: "group", "aria-label": "Javob variantlari" }, buttons));
}

export const renderLetterSound = (ex, onAnswer) => renderChoice("letter-sound", ex, onAnswer);
export const renderRead = (ex, onAnswer) => renderChoice("read", ex, onAnswer);
export const renderChoiceRuUz = (ex, onAnswer) => renderChoice("choice-ru-uz", ex, onAnswer);
export const renderChoiceUzRu = (ex, onAnswer) => renderChoice("choice-uz-ru", ex, onAnswer);
export const renderListen = (ex, onAnswer) => renderChoice("listen", ex, onAnswer);

const RENDERERS = {
  "letter-sound": renderLetterSound,
  read: renderRead,
  "choice-ru-uz": renderChoiceRuUz,
  "choice-uz-ru": renderChoiceUzRu,
  listen: renderListen,
  type: renderType,
  pairs: renderPairs,
  build: renderBuild,
};

/**
 * @param {import("../exercises.js").Exercise} ex
 * @param {(response: any) => {status: string, expected: any}} onAnswer
 * @returns {HTMLElement}
 */
export function renderExercise(ex, onAnswer) {
  const render = RENDERERS[ex.type];
  if (render === undefined) throw new Error(`Unknown exercise type "${ex.type}"`);
  return render(ex, onAnswer);
}
