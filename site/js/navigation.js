// Screen navigation on top of the browser history, so the browser Back button,
// Android Back and the iPhone swipe-back all work. Pure: the history object
// and the screen renderer are passed in.
//
// Every entry stores {screen, params, depth}. `depth` counts in-app pushes
// since the page was opened (0 = the first screen), which tells back() whether
// there is an in-app entry to return to or whether the learner arrived
// directly on a deep screen.

/** @typedef {{screen: string, params: object, depth: number}} Entry */
/** @typedef {{pushState: Function, replaceState: Function, back: Function}} HistoryLike */

const HOME = "map";

/** An entry from `history.state`, or the home screen if the state is missing or foreign. */
function toEntry(state) {
  if (typeof state?.screen !== "string") return { screen: HOME, params: {}, depth: 0 };
  const params = typeof state.params === "object" && state.params !== null ? state.params : {};
  return { screen: state.screen, params, depth: Number.isInteger(state.depth) && state.depth > 0 ? state.depth : 0 };
}

/**
 * @param {{history: HistoryLike, show: (screen: string, params: object) => void}} options
 */
export function createNavigation({ history, show }) {
  /** @type {Entry} */
  let current = toEntry(null);

  /** Keeps the entry in the browser history; a blocked history API must not stop the app. */
  function remember(entry, replace) {
    try {
      if (replace) history.replaceState(entry, "");
      else history.pushState(entry, "");
    } catch (error) {
      console.error("History is not available", error);
    }
  }

  function go(screen, params = {}, { replace = false } = {}) {
    const entry = { screen, params, depth: replace ? current.depth : current.depth + 1 };
    remember(entry, replace);
    current = entry;
    show(screen, params);
  }

  return {
    get current() {
      return current;
    },
    go,
    /**
     * In-app "back": returns to the previous in-app screen without adding a
     * history entry. With no in-app history (a screen opened directly),
     * replaces the current entry with `fallback` instead of leaving the app.
     * @param {string} [fallback]
     */
    back(fallback = HOME) {
      if (current.depth > 0) history.back();
      else go(fallback, {}, { replace: true });
    },
    /** The browser went to another entry (popstate): draw it. @param {any} state */
    pop(state) {
      current = toEntry(state);
      show(current.screen, current.params);
    },
  };
}

/**
 * Coming back to the app: the map is redrawn only when the calendar day changed
 * (new streak and daily goal). Redrawing on every resume would reset the scroll
 * position and replay the entrance animation, and iPhone resumes constantly.
 * @param {{screen: string, renderedDay: string, today: string, sheetOpen: boolean}} situation
 * @returns {boolean}
 */
export function shouldRefreshOnResume({ screen, renderedDay, today, sheetOpen }) {
  return screen === HOME && !sheetOpen && renderedDay !== today;
}
