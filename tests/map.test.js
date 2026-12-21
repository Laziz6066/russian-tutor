// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { emptyState } from "../site/js/progress.js";
import { afterShow, render } from "../site/js/ui/map.js";
import { fakeApp, fakeLevel, mount } from "./app-helpers.js";

const levels = [fakeLevel(1), fakeLevel(2), fakeLevel(3), fakeLevel(4, { approved: false })];
const passed = (...ids) => ({ ...emptyState(), lessons: Object.fromEntries(ids.map((id) => [id, { stars: 2 }])) });

beforeEach(() => {
  document.body.replaceChildren();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("afterShow: the map opens at the current station", () => {
  test("centers the current station in the viewport, without smooth scrolling", () => {
    const app = fakeApp({ levels, state: passed("1-1", "1-2") });
    const screen = mount(render(app));
    const spy = vi.fn();
    const current = screen.querySelector(".stop--current");
    current.scrollIntoView = spy;
    afterShow(screen);
    expect(current.textContent).toContain("Bekat 2");
    expect(spy).toHaveBeenCalledOnce();
    const options = spy.mock.calls[0][0];
    expect(options.block).toBe("center");
    expect(options.behavior ?? "auto").toBe("auto");
  });

  test("with nothing open yet (every station soon) it does nothing and does not throw", () => {
    const app = fakeApp({ levels: [fakeLevel(1, { approved: false })] });
    const screen = mount(render(app));
    expect(screen.querySelector(".stop--current")).toBeNull();
    expect(() => afterShow(screen)).not.toThrow();
  });
});

describe("render", () => {
  test("one station per level with Uzbek on top and Russian below", () => {
    const screen = mount(render(fakeApp({ levels })));
    const stops = [...screen.querySelectorAll(".stop")];
    expect(stops).toHaveLength(4);
    const first = stops[0];
    expect(first.querySelector(".sign__uz").textContent).toBe("Bekat 1");
    expect(first.querySelector(".sign__ru").textContent).toBe("Станция 1");
    expect(stops.map((stop) => stop.className.replace("stop stop--", ""))).toEqual(["current", "locked", "locked", "soon"]);
  });

  test("a station tap opens the lesson list and a lesson goes to app.go('lesson')", () => {
    const app = fakeApp({ levels });
    const screen = mount(render(app));
    screen.querySelector(".stop--current .stop__btn").click();
    const rows = document.querySelectorAll(".lesson-row");
    expect(rows).toHaveLength(2);
    rows[1].click();
    expect(app.go).toHaveBeenCalledWith("lesson", { levelId: 1, lessonId: "1-2" });
  });

  describe("Takrorlash (the dock)", () => {
    const today = new Date();
    const day = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    const item = { id: "1-a", kind: "word", ru: "а", uz: "va", tr: "a" };
    const other = { id: "1-b", kind: "word", ru: "б", uz: "lekin", tr: "b" };
    const withItem = [{ ...fakeLevel(1), lessons: [{ id: "1-1", titleUz: "Dars", items: [item, other], sentences: [] }] }, ...levels.slice(1)];
    const lonely = [{ ...fakeLevel(1), lessons: [{ id: "1-1", titleUz: "Dars", items: [item], sentences: [] }] }, ...levels.slice(1)];
    const srsOf = (srs) => ({ ...emptyState(), srs });
    const button = (screen) => screen.querySelector(".dock__btn--review");

    test("is enabled only when something is due", () => {
      expect(button(mount(render(fakeApp({ levels })))).disabled).toBe(true);
      const some = mount(render(fakeApp({ levels: withItem, state: srsOf({ "1-a": { box: 1, due: day } }) })));
      expect(button(some).disabled).toBe(false);
      expect(button(some).textContent).toContain("1 ta so'z");
    });

    test("does not count an id that no loaded level contains", () => {
      const state = srsOf({ "1-a": { box: 1, due: day }, "9-gone": { box: 1, due: day }, "8-old": { box: 2, due: day } });
      const screen = mount(render(fakeApp({ levels: withItem, state })));
      expect(button(screen).textContent).toContain("1 ta so'z");
    });

    test("does not count an item that review cannot build an exercise for (a level with one item)", () => {
      const state = srsOf({ "1-a": { box: 1, due: day } });
      const screen = mount(render(fakeApp({ levels: lonely, state })));
      expect(button(screen).disabled).toBe(true);
      expect(button(screen).textContent).toContain("Hozircha yo'q");
    });

    test("counts the items that can be built and skips the ones that cannot", () => {
      const state = srsOf({ "1-a": { box: 1, due: day }, "1-b": { box: 1, due: day } });
      expect(button(mount(render(fakeApp({ levels: withItem, state })))).textContent).toContain("2 ta so'z");
      expect(button(mount(render(fakeApp({ levels: lonely, state })))).disabled).toBe(true);
    });

    test("an SRS holding only unknown ids leaves the button disabled", () => {
      const screen = mount(render(fakeApp({ levels: withItem, state: srsOf({ "9-gone": { box: 1, due: day } }) })));
      expect(button(screen).disabled).toBe(true);
    });
  });
});

describe("brand", () => {
  test("the header names the app \"Rus tili\"", () => {
    const screen = mount(render(fakeApp({ levels })));
    expect(screen.querySelector(".brand__name").textContent).toBe("Rus tili");
  });
});
