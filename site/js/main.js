// App start and routing. Loads the course, creates `app`, and shows one
// screen at a time. Every screen is a module exporting
// render(app, params) -> Element, registered in ROUTES below.
//
//   app = {state, store, levels, go(screen, params, {replace}), back(fallback), setState(next)}
//
// app.state is never changed in place: screens call app.setState(next),
// which keeps it in memory and saves it (a failed save shows the banner).
// app.go pushes a history entry; app.back() returns to the previous in-app
// screen (or to `fallback`, default the map, when there is none). A screen
// module may also export afterShow(element), called once it is in the page.

import { isDevRequest, loadAllLevels } from "./load-levels.js";
import { createNavigation, shouldRefreshOnResume } from "./navigation.js";
import { localDay } from "./progress.js";
import { registerServiceWorker } from "./register-sw.js";
import { createStore, requestPersist } from "./storage.js";
import { h } from "./ui/dom.js";
import { failureCard } from "./ui/failure.js";
import { renderLesson, renderReview } from "./ui/lesson.js";
import * as map from "./ui/map.js";
import * as onboarding from "./ui/onboarding.js";
import { closeSheet } from "./ui/sheet.js";
import * as settings from "./ui/settings.js";
import * as tutor from "./ui/tutor.js";

const ROUTES = {
  map,
  onboarding,
  settings,
  lesson: { render: renderLesson },
  review: { render: renderReview },
  tutor,
};

const SHEET_OPEN_CLASS = "has-sheet";

const root = document.getElementById("app");
const banner = document.getElementById("banner");

/** @type {object|null} */
let app = null;
let saveFailed = false;
/** Local day ("YYYY-MM-DD") when the screen on display was drawn. */
let renderedDay = localDay(new Date());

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
    element = failureCard("crash", () => location.reload());
  }
  renderedDay = localDay(new Date());
  root.replaceChildren(element);
  window.scrollTo(0, 0);
  route.afterShow?.(element);
  element.querySelector("[data-focus]")?.focus({ preventScroll: true });
}

const navigation = createNavigation({ history, show });

function createApp(store, levels) {
  const created = {
    state: store.load(),
    store,
    levels,
    go: navigation.go,
    back: navigation.back,
    setState(next) {
      created.state = next;
      saveFailed = !store.save(next);
      updateBanner(store);
    },
  };
  return created;
}

async function boot() {
  const dev = isDevRequest(location);
  root.replaceChildren(h("p", { class: "boot", role: "status" }, "Yuklanmoqda…"));
  let loaded;
  try {
    loaded = await loadAllLevels((path) => fetch(path), { dev });
  } catch (error) {
    console.error("Could not load the course", error);
    root.replaceChildren(failureCard("load", boot));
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
  navigation.go(first, {}, { replace: true });
}

window.addEventListener("popstate", (event) => {
  if (app !== null) navigation.pop(event.state);
});

// Coming back to the app after midnight: refresh the streak and daily goal.
// Not on every resume: that would reset the scroll position and replay the
// entrance animation.
document.addEventListener("visibilitychange", () => {
  if (app === null || document.visibilityState !== "visible") return;
  const situation = {
    screen: navigation.current.screen,
    renderedDay,
    today: localDay(new Date()),
    sheetOpen: document.documentElement.classList.contains(SHEET_OPEN_CLASS),
  };
  if (shouldRefreshOnResume(situation)) show(navigation.current.screen, navigation.current.params);
});

// Offline support is registered after the first screen is up, so it never slows the start.
boot().finally(registerServiceWorker);
