import { describe, expect, test, vi } from "vitest";
import { createNavigation, shouldRefreshOnResume } from "../site/js/navigation.js";

/**
 * Browser history stand-in: a stack with a cursor. back() moves the cursor and,
 * like a browser, reports the entry's state to the navigation (popstate).
 */
function fakeBrowser() {
  const browser = {
    stack: [null],
    cursor: 0,
    shown: [],
    pushState(state) {
      browser.stack.splice(browser.cursor + 1);
      browser.stack.push(state);
      browser.cursor += 1;
    },
    replaceState(state) {
      browser.stack[browser.cursor] = state;
    },
    back() {
      if (browser.cursor === 0) return;
      browser.cursor -= 1;
      browser.nav.pop(browser.stack[browser.cursor]);
    },
    screens: () => browser.stack.map((entry) => entry?.screen ?? null),
    lastShown: () => browser.shown.at(-1)?.screen,
  };
  browser.nav = createNavigation({
    history: browser,
    show: (screen, params) => browser.shown.push({ screen, params }),
  });
  return browser;
}

describe("go", () => {
  test("pushes an entry and draws the screen", () => {
    const b = fakeBrowser();
    b.nav.go("map", {}, { replace: true });
    b.nav.go("settings");
    expect(b.screens()).toEqual(["map", "settings"]);
    expect(b.lastShown()).toBe("settings");
    expect(b.nav.current.screen).toBe("settings");
  });

  test("replace changes the current entry instead of adding one", () => {
    const b = fakeBrowser();
    b.nav.go("onboarding", {}, { replace: true });
    b.nav.go("map", {}, { replace: true });
    expect(b.screens()).toEqual(["map"]);
  });

  test("params travel with the entry", () => {
    const b = fakeBrowser();
    b.nav.go("map", {}, { replace: true });
    b.nav.go("lesson", { levelId: 1, lessonId: "1-3" });
    expect(b.stack[1].params).toEqual({ levelId: 1, lessonId: "1-3" });
    expect(b.shown.at(-1).params).toEqual({ levelId: 1, lessonId: "1-3" });
  });

  test("a history API that throws does not stop the screen from showing", () => {
    const show = vi.fn();
    const nav = createNavigation({
      history: {
        pushState() {
          throw new Error("SecurityError");
        },
        replaceState() {
          throw new Error("SecurityError");
        },
        back() {},
      },
      show,
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    nav.go("settings");
    expect(show).toHaveBeenCalledWith("settings", {});
    vi.restoreAllMocks();
  });
});

describe("back: in-app Back never leaves duplicate entries", () => {
  test("Settings -> back returns to the map", () => {
    const b = fakeBrowser();
    b.nav.go("map", {}, { replace: true });
    b.nav.go("settings");
    b.nav.back();
    expect(b.lastShown()).toBe("map");
    expect(b.cursor).toBe(0);
    b.nav.go("settings");
    expect(b.screens()).toEqual(["map", "settings"]);
  });

  test("voice re-check from Settings: finishing goes back to the same Settings entry", () => {
    const b = fakeBrowser();
    b.nav.go("map", {}, { replace: true });
    b.nav.go("settings");
    b.nav.go("onboarding", { step: "voice", back: "settings" });
    b.nav.back("settings");
    expect(b.lastShown()).toBe("settings");
    expect(b.cursor).toBe(1);
    expect(b.screens().slice(0, b.cursor + 1)).toEqual(["map", "settings"]);
    b.nav.back();
    expect(b.lastShown()).toBe("map");
    expect(b.cursor).toBe(0);
  });

  test("opened straight on a deep route (no in-app history): back still lands on the map", () => {
    const b = fakeBrowser();
    b.nav.go("settings", {}, { replace: true });
    b.nav.back();
    expect(b.lastShown()).toBe("map");
    expect(b.screens()).toEqual(["map"]);
  });

  test("the fallback screen is used when there is nowhere to go back to", () => {
    const b = fakeBrowser();
    b.nav.go("onboarding", { step: "voice", back: "settings" }, { replace: true });
    b.nav.back("settings");
    expect(b.lastShown()).toBe("settings");
    expect(b.screens()).toEqual(["settings"]);
  });

  test("a replaced entry keeps its depth, so Back still pops it", () => {
    const b = fakeBrowser();
    b.nav.go("map", {}, { replace: true });
    b.nav.go("settings");
    b.nav.go("settings", { restored: true }, { replace: true });
    expect(b.screens()).toEqual(["map", "settings"]);
    b.nav.back();
    expect(b.lastShown()).toBe("map");
  });

  test("lesson placeholder opened from the map goes back to the map", () => {
    const b = fakeBrowser();
    b.nav.go("map", {}, { replace: true });
    b.nav.go("lesson", { levelId: 1, lessonId: "1-1" });
    b.nav.back();
    expect(b.lastShown()).toBe("map");
    expect(b.cursor).toBe(0);
  });
});

describe("pop (browser Back / swipe-back)", () => {
  test("draws the entry that the browser went back to", () => {
    const b = fakeBrowser();
    b.nav.go("map", {}, { replace: true });
    b.nav.go("settings");
    b.back();
    expect(b.lastShown()).toBe("map");
    expect(b.nav.current.depth).toBe(0);
  });

  test("an entry without state (or garbage) shows the map", () => {
    const b = fakeBrowser();
    b.nav.pop(null);
    expect(b.lastShown()).toBe("map");
    b.nav.pop({ screen: 42 });
    expect(b.shown.at(-1)).toEqual({ screen: "map", params: {} });
    b.nav.pop("settings");
    expect(b.shown.at(-1)).toEqual({ screen: "map", params: {} });
  });
});

describe("shouldRefreshOnResume", () => {
  const base = { screen: "map", renderedDay: "2026-12-20", today: "2026-12-20", sheetOpen: false };

  test("coming back on the same day changes nothing: no re-render, no scroll reset", () => {
    expect(shouldRefreshOnResume(base)).toBe(false);
  });

  test("the day changed while the app was in the background", () => {
    expect(shouldRefreshOnResume({ ...base, today: "2026-12-21" })).toBe(true);
  });

  test("only the map shows the streak and goal", () => {
    expect(shouldRefreshOnResume({ ...base, screen: "settings", today: "2026-12-21" })).toBe(false);
  });

  test("an open sheet is not closed under the learner's finger", () => {
    expect(shouldRefreshOnResume({ ...base, today: "2026-12-21", sheetOpen: true })).toBe(false);
  });
});
