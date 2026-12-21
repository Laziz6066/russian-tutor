// Full-screen error card with a retry button: used when the course cannot be
// loaded or a screen crashes while drawing.

import { band } from "./band.js";
import { h } from "./dom.js";

/**
 * load  - the course files could not be fetched: a connection problem.
 * crash - a screen threw while drawing: a bug, so "check the internet" would mislead.
 */
export const FAILURE_TEXT = {
  load: { title: "Yuklab bo'lmadi", text: "Internetni tekshiring va qayta urinib ko'ring." },
  crash: { title: "Xatolik yuz berdi", text: "Qayta urinib ko'ring." },
};

/**
 * @param {"load"|"crash"} kind
 * @param {() => void} onRetry
 * @returns {HTMLElement}
 */
export function failureCard(kind, onRetry) {
  const { title, text } = FAILURE_TEXT[kind];
  return h(
    "div",
    { class: "screen boot-error" },
    band("fail", h("p", { class: "hero__brand" }, "Rus tili")),
    h(
      "main",
      { class: "boot-error__body" },
      h(
        "div",
        { class: "card soon__card", role: "alert" },
        h("h1", { class: "step-title", tabindex: -1, "data-focus": "" }, title),
        h("p", { class: "lead" }, text),
      ),
      h("button", { class: "btn btn--primary", type: "button", onclick: onRetry }, "Qayta urinish"),
    ),
  );
}
