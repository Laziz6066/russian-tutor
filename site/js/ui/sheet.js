// Bottom sheet (modal dialog). One at a time; closes on the backdrop, the
// close button, Escape, or when the app changes screen (closeSheet()).

import { closeIcon } from "./icons.js";
import { h } from "./dom.js";

const OPEN_CLASS = "has-sheet";
const FOCUSABLE = "button:not([disabled]), [href], input, textarea, select, [tabindex]:not([tabindex='-1'])";

/** @type {null | (() => void)} */
let closeCurrent = null;

/** Closes the open sheet, if any. Safe to call at any time. */
export function closeSheet() {
  if (closeCurrent) closeCurrent();
}

/**
 * @param {{title: string, subtitle?: string, children?: any[]}} options
 *        subtitle is the Russian name shown under the title
 * @returns {() => void} close function
 */
export function openSheet({ title, subtitle = "", children = [] }) {
  closeSheet();
  const opener = document.activeElement;
  const titleId = "sheet-title";
  const closeButton = h(
    "button",
    { class: "icon-btn", type: "button", "aria-label": "Yopish", onclick: () => closeSheet() },
    closeIcon(),
  );
  const panel = h(
    "section",
    { class: "sheet", role: "dialog", "aria-modal": "true", "aria-labelledby": titleId },
    h("div", { class: "sheet__grab", "aria-hidden": "true" }),
    h(
      "header",
      { class: "sheet__head" },
      h(
        "div",
        { class: "sheet__titles" },
        h("h2", { id: titleId, class: "sheet__title" }, title),
        subtitle ? h("p", { class: "sheet__sub", lang: "ru" }, subtitle) : null,
      ),
      closeButton,
    ),
    h("div", { class: "sheet__body" }, ...children),
  );
  const root = h("div", { class: "sheet-root" }, h("div", { class: "sheet-backdrop", onclick: () => closeSheet() }), panel);

  const onKey = (event) => {
    if (event.key === "Escape") closeSheet();
    else if (event.key === "Tab") keepFocusInside(event, panel);
  };
  document.addEventListener("keydown", onKey);
  document.documentElement.classList.add(OPEN_CLASS);
  document.body.append(root);
  closeButton.focus({ preventScroll: true });

  closeCurrent = () => {
    closeCurrent = null;
    document.removeEventListener("keydown", onKey);
    document.documentElement.classList.remove(OPEN_CLASS);
    root.remove();
    if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
  };
  return closeCurrent;
}

/** Tab / Shift+Tab wrap around inside the sheet. */
function keepFocusInside(event, panel) {
  const items = [...panel.querySelectorAll(FOCUSABLE)];
  if (items.length === 0) return;
  const first = items[0];
  const last = items[items.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}
