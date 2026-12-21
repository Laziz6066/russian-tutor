// Small inline SVG icons. They use currentColor, so CSS decides the colour.
// Each icon is decorative (aria-hidden): the button around it has the label.

import { s } from "./dom.js";

/** @param {number} size @param {string} viewBox */
const svg = (size, viewBox, props, ...children) =>
  s("svg", { width: size, height: size, viewBox, "aria-hidden": "true", focusable: "false", ...props }, ...children);

const STAR_PATH = "M12 2.6l2.9 6.1 6.7.9-4.9 4.6 1.2 6.6L12 17.5l-5.9 3.3 1.2-6.6L2.4 9.6l6.7-.9z";

/** Five-point star; `filled` false draws only the outline. */
export function starIcon(size = 18, filled = true) {
  return svg(
    size,
    "0 0 24 24",
    { class: filled ? "star star--on" : "star star--off" },
    s("path", { d: STAR_PATH, fill: filled ? "currentColor" : "none", stroke: "currentColor", "stroke-width": 1.8, "stroke-linejoin": "round" }),
  );
}

export function gearIcon(size = 24) {
  return svg(
    size,
    "0 0 24 24",
    {},
    s("circle", { cx: 12, cy: 12, r: 5.4, fill: "none", stroke: "currentColor", "stroke-width": 2.4 }),
    s("circle", {
      cx: 12,
      cy: 12,
      r: 8.6,
      fill: "none",
      stroke: "currentColor",
      "stroke-width": 3.4,
      "stroke-dasharray": "3 3.754",
      "stroke-dashoffset": 1.5,
    }),
  );
}

export function lockIcon(size = 18) {
  return svg(
    size,
    "0 0 24 24",
    {},
    s("rect", { x: 5, y: 10.5, width: 14, height: 10, rx: 2.5, fill: "currentColor" }),
    s("path", { d: "M8 10.5V8a4 4 0 118 0v2.5", fill: "none", stroke: "currentColor", "stroke-width": 2.2, "stroke-linecap": "round" }),
  );
}

export function checkIcon(size = 18) {
  return svg(
    size,
    "0 0 24 24",
    {},
    s("path", { d: "M5 12.5l4.5 4.5L19 7.5", fill: "none", stroke: "currentColor", "stroke-width": 3.2, "stroke-linecap": "round", "stroke-linejoin": "round" }),
  );
}

/** Chevron pointing right (rotate with CSS for other directions). */
export function chevronIcon(size = 18) {
  return svg(
    size,
    "0 0 24 24",
    {},
    s("path", { d: "M9 5l7 7-7 7", fill: "none", stroke: "currentColor", "stroke-width": 2.8, "stroke-linecap": "round", "stroke-linejoin": "round" }),
  );
}

export function backIcon(size = 22) {
  return svg(
    size,
    "0 0 24 24",
    {},
    s("path", { d: "M15 5l-7 7 7 7", fill: "none", stroke: "currentColor", "stroke-width": 2.8, "stroke-linecap": "round", "stroke-linejoin": "round" }),
  );
}

export function closeIcon(size = 22) {
  return svg(
    size,
    "0 0 24 24",
    {},
    s("path", { d: "M6 6l12 12M18 6L6 18", fill: "none", stroke: "currentColor", "stroke-width": 2.8, "stroke-linecap": "round" }),
  );
}

export function speakerIcon(size = 22) {
  return svg(
    size,
    "0 0 24 24",
    {},
    s("path", { d: "M4 9.5h3.5L12 5.5v13l-4.5-4H4z", fill: "currentColor" }),
    s("path", { d: "M15.5 9a4.2 4.2 0 010 6M18 6.5a8 8 0 010 11", fill: "none", stroke: "currentColor", "stroke-width": 2, "stroke-linecap": "round" }),
  );
}

/** Two arrows chasing each other: review. */
export function repeatIcon(size = 22) {
  return svg(
    size,
    "0 0 24 24",
    {},
    s("path", {
      d: "M17 3.5l3 3-3 3M4 11V9.5a3 3 0 013-3h13M7 20.5l-3-3 3-3M20 13v1.5a3 3 0 01-3 3H4",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": 2.2,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    }),
  );
}

/** Speech bubble: the tutor. */
export function chatIcon(size = 22) {
  return svg(
    size,
    "0 0 24 24",
    {},
    s("path", { d: "M5 4.5h14a2 2 0 012 2v9a2 2 0 01-2 2h-7l-5 3.5v-3.5H5a2 2 0 01-2-2v-9a2 2 0 012-2z", fill: "currentColor" }),
    s("circle", { cx: 8.5, cy: 11, r: 1.3, class: "icon-hole" }),
    s("circle", { cx: 12, cy: 11, r: 1.3, class: "icon-hole" }),
    s("circle", { cx: 15.5, cy: 11, r: 1.3, class: "icon-hole" }),
  );
}

/** Front view of a metro train, standing on the line next to the current station. */
export function trainIcon(size = 34) {
  return svg(
    size,
    "0 0 32 40",
    { class: "train" },
    s("rect", { class: "train__body", x: 3, y: 2, width: 26, height: 32, rx: 9, "stroke-width": 2.5 }),
    s("rect", { class: "train__glass", x: 7.5, y: 7, width: 17, height: 11, rx: 3.5 }),
    s("path", { d: "M12 11.5h8", stroke: "#fff", "stroke-width": 1.6, "stroke-linecap": "round", opacity: 0.7 }),
    s("circle", { class: "train__lamp", cx: 10, cy: 26, r: 2.6, "stroke-width": 1.2 }),
    s("circle", { class: "train__lamp", cx: 22, cy: 26, r: 2.6, "stroke-width": 1.2 }),
    s("path", { class: "train__wheels", d: "M8 37.5h4M20 37.5h4", "stroke-width": 2.5, "stroke-linecap": "round" }),
  );
}

/** A keyboard: switches the tutor's input to the on-screen Russian keys. */
export function keyboardIcon(size = 24) {
  return svg(
    size,
    "0 0 24 24",
    {},
    s("rect", { x: 2.5, y: 6, width: 19, height: 12, rx: 3, fill: "none", stroke: "currentColor", "stroke-width": 2.2 }),
    s("path", { d: "M6.5 10h.01M10 10h.01M14 10h.01M17.5 10h.01M7 14h10", fill: "none", stroke: "currentColor", "stroke-width": 2.4, "stroke-linecap": "round" }),
  );
}

/** A microphone: speak the answer. */
export function micIcon(size = 24) {
  return svg(
    size,
    "0 0 24 24",
    {},
    s("rect", { x: 9, y: 3, width: 6, height: 11, rx: 3, fill: "currentColor" }),
    s("path", { d: "M5.5 11.5a6.5 6.5 0 0013 0M12 18v3", fill: "none", stroke: "currentColor", "stroke-width": 2.2, "stroke-linecap": "round" }),
  );
}

/** A paper plane: send the message. */
export function sendIcon(size = 22) {
  return svg(size, "0 0 24 24", {}, s("path", { d: "M3.5 11.2L20.5 3.5l-6.8 17-2.6-7.1z", fill: "currentColor" }));
}
