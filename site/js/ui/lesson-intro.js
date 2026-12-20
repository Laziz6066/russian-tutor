// Intro cards: before the exercises, one card per new item of the lesson.
// Russian, how it is read (`tr`, the stressed syllable in capitals), the
// Uzbek meaning, a speaker button (only if the phone has a Russian voice),
// the item's note, and for letters an example word. The first card also
// carries the lesson's tip.

import { h } from "./dom.js";
import { fit, speakerButton } from "./widget-parts.js";

/**
 * @param {import("../content.js").Item} item
 * @param {{index: number, total: number, tipUz?: string, canSpeak: boolean}} options
 * @returns {HTMLElement}
 */
export function introCard(item, { index, total, tipUz, canSpeak }) {
  const tip =
    index === 0 && tipUz
      ? h("div", { class: "intro__tip" }, h("strong", {}, "Maslahat"), h("p", {}, tipUz))
      : null;
  return h(
    "div",
    { class: `intro intro--${item.kind}` },
    h("p", { class: "intro__count", "aria-label": `${index + 1} / ${total}` }, `${index + 1} / ${total}`),
    tip,
    h(
      "section",
      { class: "intro__card card", "aria-label": item.uz },
      h("div", { class: "intro__head" }, h("p", { class: "intro__ru", lang: "ru", style: fit(item.ru) }, item.ru), canSpeak ? speakerButton(item.ru, { big: true }) : null),
      h("p", { class: "intro__label" }, "O'qilishi"),
      h("p", { class: "intro__tr" }, item.tr),
      h("p", { class: "intro__uz" }, item.uz),
      item.noteUz ? h("p", { class: "intro__note" }, item.noteUz) : null,
      item.example ? example(item.example) : null,
    ),
  );
}

function example({ ru, tr, uz }) {
  return h(
    "p",
    { class: "intro__example" },
    h("span", { class: "intro__label" }, "Misol"),
    h("span", { class: "intro__example-ru", lang: "ru" }, ru),
    h("span", { class: "intro__example-tr" }, tr),
    h("span", { class: "intro__example-uz" }, uz),
  );
}

/**
 * The buttons under a card: "Oldingisi" (not on the first) and "Keyingisi",
 * which is "Boshlash" on the last card.
 * @param {{index: number, total: number, onPrev: () => void, onNext: () => void}} options
 * @returns {HTMLElement[]} one wrapper holding the buttons
 */
export function introActions({ index, total, onPrev, onNext }) {
  const last = index === total - 1;
  const next = h("button", { class: "btn btn--primary", type: "button", onclick: onNext }, last ? "Boshlash" : "Keyingisi");
  const prev = index === 0 ? null : h("button", { class: "btn btn--ghost lesson__prev", type: "button", onclick: onPrev }, "Oldingisi");
  return [h("div", { class: "lesson__actions" }, prev, next)];
}
