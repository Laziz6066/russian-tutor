// Stand-in for the screens built in later tasks (lesson, review, tutor).
// A later task replaces the matching entry of the routes table in main.js.

import { topBar } from "./band.js";
import { h } from "./dom.js";

/**
 * @param {string} titleUz screen title
 * @returns {{render: (app: object) => HTMLElement}}
 */
export function soon(titleUz) {
  return {
    render(app) {
      return h(
        "div",
        { class: "screen soon" },
        topBar("soon", titleUz, { label: "Xaritaga qaytish", onClick: () => app.go("map") }),
        h(
          "main",
          { class: "soon__body" },
          h("div", { class: "card soon__card" }, h("h2", { class: "step-title" }, "Tez orada"), h("p", { class: "lead" }, "Bu bo'lim hali tayyor emas.")),
          h("button", { class: "btn btn--primary", type: "button", onclick: () => app.go("map") }, "Xaritaga qaytish"),
        ),
      );
    },
  };
}
