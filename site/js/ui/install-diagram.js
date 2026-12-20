// Picture for the "add to home screen" step: (1) the Share button in the
// toolbar of Safari, (2) the "Bosh ekranga qo'shish" row of the share menu.
// Hand-drawn SVG; colours come from CSS classes (.dg-*) so both themes work.

import { s } from "./dom.js";

const bar = (x, y, width, extra = "") => s("rect", { class: `dg-bar ${extra}`.trim(), x, y, width, height: 6, rx: 3 });

/** Share icon: a box with an arrow leaving it, centred on (cx, cy). */
function shareGlyph(cx, cy, extraClass = "") {
  const x = cx - 7;
  const y = cy - 9;
  return s(
    "g",
    { class: `dg-line ${extraClass}`.trim() },
    s("path", { d: `M${cx} ${y + 11}V${y}M${cx - 4} ${y + 4}L${cx} ${y}L${cx + 4} ${y + 4}` }),
    s("path", { d: `M${x + 3.5} ${y + 7}H${x + 1.5}a1.5 1.5 0 00-1.5 1.5v9a1.5 1.5 0 001.5 1.5h11a1.5 1.5 0 001.5-1.5v-9a1.5 1.5 0 00-1.5-1.5h-2` }),
  );
}

function badge(cx, cy, label) {
  return s(
    "g",
    {},
    s("circle", { class: "dg-badge", cx, cy, r: 11 }),
    s("text", { class: "dg-badge-text", x: cx, y: cy + 4.5, "text-anchor": "middle" }, label),
  );
}

/** Left panel: phone with the Safari toolbar, Share highlighted. */
function phonePanel() {
  const icons = [26, 51, 101, 126].map((x) => s("circle", { class: "dg-dot", cx: x, cy: 163, r: 5.5 }));
  return s(
    "g",
    {},
    s("rect", { class: "dg-frame", x: 6, y: 6, width: 140, height: 180, rx: 22 }),
    bar(24, 30, 104),
    bar(24, 46, 76, "dg-bar--short"),
    bar(24, 62, 96),
    s("rect", { class: "dg-card", x: 24, y: 80, width: 104, height: 38, rx: 8 }),
    s("rect", { class: "dg-toolbar", x: 9, y: 140, width: 134, height: 43, rx: 18 }),
    ...icons,
    s("circle", { class: "dg-pulse", cx: 76, cy: 163, r: 16 }),
    s("circle", { class: "dg-spot", cx: 76, cy: 163, r: 15 }),
    shareGlyph(76, 163, "dg-line--dark"),
    badge(22, 22, "1"),
  );
}

/** Right panel: share menu, the "add to home screen" row highlighted. */
function menuPanel() {
  const row = (y, label) =>
    s("g", {}, s("rect", { class: "dg-row", x: 178, y, width: 128, height: 26, rx: 8 }), bar(190, y + 10, label, "dg-bar--short"));
  return s(
    "g",
    {},
    s("rect", { class: "dg-frame", x: 170, y: 6, width: 144, height: 180, rx: 22 }),
    row(34, 70),
    row(64, 56),
    s("rect", { class: "dg-pick", x: 178, y: 96, width: 128, height: 34, rx: 9 }),
    s("text", { class: "dg-label", x: 188, y: 117, textLength: 112, lengthAdjust: "spacingAndGlyphs" }, "Bosh ekranga qo'shish"),
    row(138, 64),
    badge(186, 22, "2"),
  );
}

/** Arrow between the two panels. */
function arrow() {
  return s("path", { class: "dg-arrow", d: "M153 96l8 8-8 8" });
}

/** @returns {SVGElement} */
export function installDiagram() {
  return s(
    "svg",
    { class: "diagram", viewBox: "0 0 320 192", role: "img", "aria-label": "Safari: Ulashish tugmasi, so'ng Bosh ekranga qo'shish" },
    phonePanel(),
    arrow(),
    menuPanel(),
  );
}
