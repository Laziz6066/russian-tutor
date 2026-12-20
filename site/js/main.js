// App start and routing. Loads the course, creates `app`, and shows one
// screen at a time. Every screen is a module exporting
// render(app, params) -> Element, registered in ROUTES below. Later tasks
// replace the `soon(...)` entries with the real lesson / review / tutor.
//
//   app = {state, store, levels, go(screen, params, {replace}), setState(next)}
//
// app.state is never changed in place: screens call app.setState(next),
// which keeps it in memory and saves it (a failed save shows the banner).

import { isDevRequest, loadAllLevels } from "./load-levels.js";
import { createStore, requestPersist } from "./storage.js";
import { band } from "./ui/band.js";
import { h } from "./ui/dom.js";
import * as map from "./ui/map.js";
import * as onboarding from "./ui/onboarding.js";
import { closeSheet } from "./ui/sheet.js";
import * as settings from "./ui/settings.js";
import { soon } from "./ui/soon.js";

const ROUTES = {
  map,
  onboarding,
  settings,
  lesson: soon("Dars"),
  review: soon("Takrorlash"),
  tutor: soon("Ustoz"),
};

const SHEET_OPEN_CLASS = "has-sheet";

const root = document.getElementById("app");
const banner = document.getElementById("banner");

/** @type {{screen: string, params: object}} */
let current = { screen: "map", params: {} };
/** @type {object|null} */
let app = null;
let saveFailed = false;

function updateBanner(store) {
  banner.hidden = store.available && !saveFailed;
}

/** Draws `screen` without touching the history. */
function show(screen, params) {
  closeSheet();
  const route = ROUTES[screen] ?? ROUTES.map;
  let element;
  try {
    element = route.render(app, params);
  } catch (error) {
    console.error(`Screen "${screen}" failed to render`, error);
    element = failureCard(() => location.reload(), "Qayta urinish");
  }
  current = { screen, params };
  root.replaceChildren(element);
  window.scrollTo(0, 0);
  element.querySelector("[data-focus]")?.focus({ preventScroll: true });
}

/** Navigation with browser history, so the Back button and swipe-back work. */
function go(screen, params = {}, { replace = false } = {}) {
  try {
    const entry = { screen, params };
    if (replace) history.replaceState(entry, "");
    else history.pushState(entry, "");
  } catch (error) {
    console.error("History is not available", error);
  }
  show(screen, params);
}

function createApp(store, levels) {
  const created = {
    state: store.load(),
    store,
    levels,
    go,
    setState(next) {
      created.state = next;
      saveFailed = !store.save(next);
      updateBanner(store);
    },
  };
  return created;
}

/** A card with a title, one sentence and one button (load errors, crashes). */
function failureCard(onRetry, buttonLabel) {
  return h(
    "div",
    { class: "screen boot-error" },
    band("fail", h("p", { class: "hero__brand" }, "Ruscha")),
    h(
      "main",
      { class: "boot-error__body" },
      h(
        "div",
        { class: "card soon__card", role: "alert" },
        h("h1", { class: "step-title", tabindex: -1, "data-focus": "" }, "Yuklab bo'lmadi"),
        h("p", { class: "lead" }, "Internetni tekshiring va qayta urinib ko'ring."),
      ),
      h("button", { class: "btn btn--primary", type: "button", onclick: onRetry }, buttonLabel),
    ),
  );
}

async function boot() {
  const dev = isDevRequest(location);
  root.replaceChildren(h("p", { class: "boot", role: "status" }, "Yuklanmoqda…"));
  let loaded;
  try {
    loaded = await loadAllLevels((path) => fetch(path), { dev });
  } catch (error) {
    console.error("Could not load the course", error);
    root.replaceChildren(failureCard(boot, "Qayta urinish"));
    return;
  }
  for (const problem of loaded.problems) {
    console.error(`Level ${problem.levelId} is not valid and stays closed:\n${problem.errors.join("\n")}`);
  }
  if (dev) document.title = `[dev] ${document.title}`;
  const store = createStore();
  app = createApp(store, loaded.levels);
  updateBanner(store);
  requestPersist();
  const first = app.state.settings.onboarded ? "map" : "onboarding";
  go(first, {}, { replace: true });
}

window.addEventListener("popstate", (event) => {
  if (app === null) return;
  show(event.state?.screen ?? "map", event.state?.params ?? {});
});

// Coming back to the app after midnight: refresh the streak and daily goal.
document.addEventListener("visibilitychange", () => {
  const sheetOpen = document.documentElement.classList.contains(SHEET_OPEN_CLASS);
  if (app !== null && document.visibilityState === "visible" && current.screen === "map" && !sheetOpen) {
    show("map", {});
  }
});

boot();
