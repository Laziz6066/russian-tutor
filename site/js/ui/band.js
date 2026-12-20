// The cobalt band at the top of every screen: a quiet Uzbek tile ornament
// (eight-point stars joined by lines, like girih tilework) with a coloured
// frieze along its bottom edge.

import { backIcon } from "./icons.js";
import { h, s } from "./dom.js";

const TILE = 44;
const WHITE = "#fff";
const TURQUOISE = "#17a2a8";
const SAFFRON = "#f4b324";

/** One tile of the star lattice; drawn very faintly so text stays readable. */
function tilePattern(id) {
  const c = TILE / 2;
  const lines = s(
    "g",
    { fill: "none", stroke: WHITE, "stroke-width": 1, opacity: 0.17 },
    s("rect", { x: 11, y: 11, width: 22, height: 22 }),
    s("rect", { x: 11, y: 11, width: 22, height: 22, transform: `rotate(45 ${c} ${c})` }),
    s("circle", { cx: c, cy: c, r: 4.5 }),
    s("path", { d: "M0 0L11 11M44 0L33 11M0 44L11 33M44 44L33 33" }),
  );
  const diamonds = s("path", {
    d: "M0-3l3 3-3 3-3-3zM44-3l3 3-3 3-3-3zM0 41l3 3-3 3-3-3zM44 41l3 3-3 3-3-3z",
    fill: WHITE,
    opacity: 0.12,
  });
  return s("pattern", { id, width: TILE, height: TILE, patternUnits: "userSpaceOnUse" }, lines, diamonds);
}

/** Turquoise and saffron diamonds in a row: the border strip of a tiled wall. */
function friezePattern(id) {
  return s(
    "pattern",
    { id, width: 16, height: 8, patternUnits: "userSpaceOnUse" },
    s("path", { d: "M4 0l4 4-4 4-4-4z", fill: TURQUOISE }),
    s("path", { d: "M12 0l4 4-4 4-4-4z", fill: SAFFRON }),
  );
}

/**
 * @param {string} id unique prefix for the SVG pattern ids
 * @returns {SVGElement[]} the tile layer and the frieze strip
 */
function decorations(id) {
  const tile = s(
    "svg",
    { class: "band__tiles", "aria-hidden": "true", focusable: "false" },
    s("defs", {}, tilePattern(`${id}-tile`)),
    s("rect", { width: "100%", height: "100%", fill: `url(#${id}-tile)` }),
  );
  const frieze = s(
    "svg",
    { class: "band__frieze", "aria-hidden": "true", focusable: "false", height: 8 },
    s("defs", {}, friezePattern(`${id}-frieze`)),
    s("rect", { width: "100%", height: 8, fill: `url(#${id}-frieze)` }),
  );
  return [tile, frieze];
}

/**
 * Full-width header band. Content goes in `.band__inner`, above the ornament.
 * @param {string} id unique per screen (used for SVG pattern ids)
 * @param {...any} children
 * @returns {HTMLElement}
 */
export function band(id, ...children) {
  const [tile, frieze] = decorations(id);
  return h("header", { class: "band" }, tile, h("div", { class: "band__inner" }, ...children), frieze);
}

/**
 * Compact band for inner screens: optional back button and the page title.
 * @param {string} id
 * @param {string} title
 * @param {{label: string, onClick: () => void}|null} back
 * @returns {HTMLElement}
 */
export function topBar(id, title, back) {
  const backButton = back
    ? h("button", { class: "icon-btn icon-btn--light", type: "button", "aria-label": back.label, onclick: back.onClick }, backIcon())
    : null;
  return band(id, h("div", { class: "band__row" }, backButton, h("h1", { class: "band__title", tabindex: -1, "data-focus": "" }, title)));
}
