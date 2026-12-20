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

  test("Takrorlash is enabled only when something is due", () => {
    const none = mount(render(fakeApp({ levels })));
    expect(none.querySelector(".dock__btn--review").disabled).toBe(true);
    const today = new Date();
    const day = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    const due = { ...emptyState(), srs: { "1-a": { box: 1, due: day } } };
    const some = mount(render(fakeApp({ levels, state: due })));
    expect(some.querySelector(".dock__btn--review").disabled).toBe(false);
    expect(some.querySelector(".dock__btn--review").textContent).toContain("1 ta so'z");
  });
});
