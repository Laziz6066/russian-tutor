// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { emptyState } from "../site/js/progress.js";
import { planSession } from "../site/js/session-plan.js";
import { INPUT_DELAY_MS, renderLesson, renderReview } from "../site/js/ui/lesson.js";
import { fakeApp, mount } from "./app-helpers.js";

vi.mock("../site/js/speech.js", () => ({ speak: vi.fn(() => Promise.resolve()), hasRussianVoice: vi.fn() }));
const { speak } = await import("../site/js/speech.js");

const TODAY = (() => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
})();

/** Small deterministic random source (mulberry32). */
function seeded(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const SEED = 11;

const word = (id, ru, uz, noteUz) => ({ id, kind: "word", ru, uz, tr: ru, ...(noteUz ? { noteUz } : {}) });
const letter = (id, ru, sound) => ({
  id,
  kind: "letter",
  ru,
  uz: `${sound} harfi`,
  tr: sound,
  sound,
  noteUz: `${sound} haqida.`,
  example: { ru: "там", uz: "u yerda", tr: "tam" },
});

const words = [
  word("1-voda", "вода", "suv", "Suv. Urg'u ikkinchi bo'g'inda."),
  word("1-dom", "дом", "uy"),
  word("1-kot", "кот", "mushuk"),
  word("1-mama", "мама", "ona"),
  word("1-papa", "папа", "ota"),
];
const letters = [letter("1-a", "А а", "a"), letter("1-k", "К к", "k"), letter("1-m", "М м", "m"), letter("1-o", "О о", "o")];
const level = {
  id: 1,
  titleUz: "Bekat 1",
  titleRu: "Станция 1",
  approved: true,
  goalUz: "Maqsad.",
  lessons: [
    { id: "1-1", titleUz: "So'zlar", tipUz: "Bu birinchi maslahat.", items: words.slice(0, 4), sentences: [{ ru: "Это мама", uz: "Bu ona", words: ["Это", "мама"] }] },
    { id: "1-2", titleUz: "Harflar", tipUz: "Harflar maslahati.", items: letters, sentences: [] },
    { id: "1-3", titleUz: "Yana", items: [words[4]], sentences: [] },
    { id: "1-4", titleUz: "Oxirgi", items: [words[0]], sentences: [] },
  ],
};
const stateWith = (over = {}) => ({ ...emptyState(), settings: { onboarded: true, voiceOk: true, accessCode: "" }, ...over });
const open = (over) => fakeApp({ state: stateWith(over), levels: [level] });

/** The exercises the screen will play: same random source, same plan. */
const expectedExercises = (state, params) => planSession(state, [level], params, { today: TODAY, rng: seeded(SEED) }).exercises;

/** The spy on Date.now (see beforeEach). */
let clock;

beforeEach(() => {
  document.body.replaceChildren();
  speak.mockClear();
  vi.spyOn(Math, "random").mockImplementation(seeded(SEED));
  // Every read of the clock moves it a second on, so the input guard (a tap right after a
  // screen appears is ignored) never gets in the way of a test that is not about it.
  let now = 0;
  clock = vi.spyOn(Date, "now").mockImplementation(() => (now += 1000));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const buttons = (root, selector = "button") => [...root.querySelectorAll(selector)];
const byText = (root, text) => buttons(root).find((b) => b.textContent.trim() === text);
const press = (key) => document.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));

/** Taps through the intro cards. */
function skipIntro(screen) {
  for (let guard = 0; guard < 20 && !screen.querySelector(".ex"); guard += 1) {
    (byText(screen, "Keyingisi") ?? byText(screen, "Boshlash")).click();
  }
}

const WRONG_LETTER = "ъ";

/** Answers the exercise on screen the right way or a wrong way. */
function answerOnScreen(screen, ex, right) {
  const root = screen.querySelector(".ex");
  if (ex.type === "type") {
    const keys = buttons(root, ".kbd__key");
    const letterKey = (l) => keys.find((b) => b.textContent === l);
    for (const l of right ? ex.answer : WRONG_LETTER) letterKey(l).click();
    root.querySelector(".ex__check").click();
  } else if (ex.type === "pairs") {
    const left = (text) => buttons(root, ".pairs__col--left .pair").find((b) => b.textContent === text);
    const rightSide = (text) => buttons(root, ".pairs__col--right .pair").find((b) => b.textContent === text);
    const entries = ex.answer.map((entry) => entry.split("="));
    if (!right) {
      left(entries[0][0]).click();
      rightSide(entries[1][1]).click();
    }
    for (const [l, r] of entries) {
      left(l).click();
      rightSide(r).click();
    }
  } else if (ex.type === "build") {
    const order = right ? ex.answer : [...ex.answer].reverse();
    for (const w of order) buttons(root, ".build__bank .tok").find((b) => b.textContent === w).click();
    root.querySelector(".ex__check").click();
  } else {
    const options = buttons(root, ".opt");
    (right ? options.find((b) => b.textContent === ex.answer) : options.find((b) => b.textContent !== ex.answer)).click();
  }
}

/** Plays every exercise; `wrongAt` lists the positions to answer wrongly. Stops before the last "Davom etish". */
function playAll(screen, exercises, wrongAt = [], { pressLastContinue = true } = {}) {
  exercises.forEach((ex, i) => {
    expect(screen.querySelector(".ex").getAttribute("data-type")).toBe(ex.type);
    answerOnScreen(screen, ex, !wrongAt.includes(i));
    if (i < exercises.length - 1 || pressLastContinue) byText(screen, "Davom etish").click();
  });
}

describe("a lesson that cannot be opened", () => {
  test("an unknown lesson shows a short message and a way back", () => {
    const app = open();
    const screen = mount(renderLesson(app, { levelId: 1, lessonId: "1-99" }));
    expect(screen.textContent).toContain("Bu dars topilmadi.");
    byText(screen, "Xaritaga qaytish").click();
    expect(app.back).toHaveBeenCalled();
    expect(app.setState).not.toHaveBeenCalled();
  });

  test("a double tap on the message's back button goes back once", () => {
    const app = open();
    const screen = mount(renderLesson(app, { levelId: 1, lessonId: "1-99" }));
    const back = byText(screen, "Xaritaga qaytish");
    back.click();
    back.click();
    expect(app.back).toHaveBeenCalledOnce();
  });

  test("a review with nothing due says so", () => {
    const app = open();
    const screen = mount(renderReview(app));
    expect(screen.textContent).toContain("Hozircha takrorlaydigan so'z yo'q.");
    expect(screen.querySelector(".ex")).toBeNull();
    byText(screen, "Xaritaga qaytish").click();
    expect(app.back).toHaveBeenCalled();
  });
});

describe("intro cards", () => {
  test("one card per item, with the Russian, how it is read, the Uzbek and the note; the tip is on the first card", () => {
    const screen = mount(renderLesson(open(), { levelId: 1, lessonId: "1-1" }));
    expect(screen.querySelector(".intro__count").textContent).toBe("1 / 4");
    expect(screen.querySelector(".intro__tip").textContent).toContain("Bu birinchi maslahat.");
    const card = screen.querySelector(".intro__card");
    expect(card.querySelector(".intro__ru").textContent).toBe(screen.querySelector(".intro__ru").textContent);
    expect(screen.querySelector(".ex")).toBeNull();
    const seen = [];
    for (let i = 0; i < 4; i += 1) {
      seen.push(screen.querySelector(".intro__ru").textContent);
      expect(screen.querySelector(".intro__tip") !== null).toBe(i === 0);
      (byText(screen, "Keyingisi") ?? byText(screen, "Boshlash")).click();
    }
    expect(seen).toEqual(["вода", "дом", "кот", "мама"]);
    expect(screen.querySelector(".ex")).not.toBeNull();
  });

  test("the note and the transliteration are shown; letters also show their example word", () => {
    const first = mount(renderLesson(open(), { levelId: 1, lessonId: "1-1" }));
    expect(first.querySelector(".intro__note").textContent).toBe("Suv. Urg'u ikkinchi bo'g'inda.");
    expect(first.querySelector(".intro__tr").textContent).toBe("вода");
    expect(first.querySelector(".intro__uz").textContent).toBe("suv");
    expect(first.querySelector(".intro__example")).toBeNull();
    const letterCard = mount(renderLesson(open(), { levelId: 1, lessonId: "1-2" }));
    expect(letterCard.querySelector(".intro__example").textContent).toContain("там");
    expect(letterCard.querySelector(".intro__example").textContent).toContain("u yerda");
  });

  test("'Oldingisi' goes back; the last card says 'Boshlash'", () => {
    const screen = mount(renderLesson(open(), { levelId: 1, lessonId: "1-1" }));
    expect(byText(screen, "Oldingisi")).toBeUndefined();
    byText(screen, "Keyingisi").click();
    expect(screen.querySelector(".intro__ru").textContent).toBe("дом");
    byText(screen, "Oldingisi").click();
    expect(screen.querySelector(".intro__ru").textContent).toBe("вода");
    byText(screen, "Keyingisi").click();
    byText(screen, "Keyingisi").click();
    byText(screen, "Keyingisi").click();
    expect(byText(screen, "Boshlash")).toBeDefined();
    expect(byText(screen, "Keyingisi")).toBeUndefined();
  });

  test("the speaker shows unless she said she heard nothing, and speaks the Russian on tap", () => {
    const loud = mount(renderLesson(open({ settings: { onboarded: true, voiceOk: null, accessCode: "" } }), { levelId: 1, lessonId: "1-1" }));
    loud.querySelector(".speaker").click();
    expect(speak).toHaveBeenCalledWith("вода");
    const quiet = mount(renderLesson(open({ settings: { onboarded: true, voiceOk: false, accessCode: "" } }), { levelId: 1, lessonId: "1-1" }));
    expect(quiet.querySelector(".speaker")).toBeNull();
  });

  test("the close button leaves without saving anything", () => {
    const app = open();
    const screen = mount(renderLesson(app, { levelId: 1, lessonId: "1-1" }));
    screen.querySelector(".lesson__close").click();
    expect(app.back).toHaveBeenCalled();
    expect(app.setState).not.toHaveBeenCalled();
  });
});

describe("playing a lesson", () => {
  const params = { levelId: 1, lessonId: "1-1" };

  test("the exercises on screen are the planned ones, 12 at most", () => {
    const planned = expectedExercises(stateWith(), params);
    expect(planned.length).toBeGreaterThan(0);
    expect(planned.length).toBeLessThanOrEqual(12);
    expect(planned.map((ex) => ex.type)).toContain("type");
    const screen = mount(renderLesson(open(), params));
    skipIntro(screen);
    expect(screen.querySelector(".ex").getAttribute("data-type")).toBe(planned[0].type);
  });

  test("no mistakes: 3 stars, XP = 10 + every answer, saved once, only after the last answer", () => {
    const app = open();
    const planned = expectedExercises(app.state, params);
    const screen = mount(renderLesson(app, params));
    skipIntro(screen);
    playAll(screen, planned, [], { pressLastContinue: false });
    expect(app.setState).toHaveBeenCalledOnce();
    expect(app.state.lessons["1-1"]).toEqual({ stars: 3 });
    expect(app.state.xp).toBe(10 + planned.length);
    byText(screen, "Davom etish").click();
    expect(app.setState).toHaveBeenCalledOnce();
    expect(screen.querySelector(".end__title").textContent).toBe("Dars tugadi!");
    expect(screen.querySelector(".end__stars").getAttribute("aria-label")).toBe("3 / 3 yulduz");
    expect(screen.querySelector(".stat--xp").textContent).toContain(`+${10 + planned.length}`);
    expect(screen.querySelector(".stat--streak").textContent).toContain("1");
    expect(screen.textContent).toContain(`${planned.length} / ${planned.length} to'g'ri`);
  });

  test("nothing is saved before the last answer", () => {
    const app = open();
    const planned = expectedExercises(app.state, params);
    const screen = mount(renderLesson(app, params));
    skipIntro(screen);
    playAll(screen, planned.slice(0, -1), [], {});
    expect(app.setState).not.toHaveBeenCalled();
    expect(app.state.xp).toBe(0);
  });

  test("exactly one wrong answer: 2 stars and XP = 10 + the right ones", () => {
    const app = open();
    const planned = expectedExercises(app.state, params);
    const screen = mount(renderLesson(app, params));
    skipIntro(screen);
    playAll(screen, planned, [1]);
    expect(app.state.lessons["1-1"]).toEqual({ stars: 2 });
    expect(app.state.xp).toBe(10 + planned.length - 1);
    expect(screen.querySelector(".end__stars").getAttribute("aria-label")).toBe("2 / 3 yulduz");
    expect(screen.textContent).toContain(`${planned.length - 1} / ${planned.length} to'g'ri`);
  });

  test("three wrong answers give 1 star", () => {
    const app = open();
    const planned = expectedExercises(app.state, params);
    const screen = mount(renderLesson(app, params));
    skipIntro(screen);
    playAll(screen, planned, [0, 1, 2]);
    expect(app.state.lessons["1-1"]).toEqual({ stars: 1 });
  });

  test("replaying with a worse result keeps the stored stars", () => {
    const app = open({ lessons: { "1-1": { stars: 3 } } });
    const planned = expectedExercises(app.state, params);
    const screen = mount(renderLesson(app, params));
    skipIntro(screen);
    playAll(screen, planned, [0, 1, 2, 3]);
    expect(app.state.lessons["1-1"]).toEqual({ stars: 3 });
    expect(screen.querySelector(".end__stars").getAttribute("aria-label")).toBe("1 / 3 yulduz");
  });

  test("a right answer: 'To'g'ri!' in turquoise; a wrong one: 'Xato', the right answer and the note", () => {
    const app = open();
    const planned = expectedExercises(app.state, params);
    const screen = mount(renderLesson(app, params));
    skipIntro(screen);
    answerOnScreen(screen, planned[0], true);
    expect(screen.querySelector(".verdict--right .verdict__head").textContent).toBe("To'g'ri!");
    expect(screen.querySelector(".verdict__label")).toBeNull();
    byText(screen, "Davom etish").click();
    expect(screen.querySelector(".verdict")).toBeNull();
    const second = planned[1];
    answerOnScreen(screen, second, false);
    expect(screen.querySelector(".verdict--wrong .verdict__head").textContent).toBe("Xato");
    expect(screen.querySelector(".verdict__label").textContent).toBe("To'g'ri javob:");
    const shown = screen.querySelector(".verdict__answer, .verdict__pairs").textContent;
    const expectedText = Array.isArray(second.answer) ? second.answer.map((e) => e.split("=")[0]).join(" ") : second.answer;
    if (second.type === "pairs") expect(shown).toContain(second.answer[0].split("=")[0]);
    else expect(shown).toBe(expectedText);
  });

  test("the verdict shows the note of the item, right or wrong, and moves focus to 'Davom etish'", () => {
    const app = open();
    const planned = expectedExercises(app.state, params);
    const index = planned.findIndex((ex) => ex.itemId === "1-voda");
    const screen = mount(renderLesson(app, params));
    skipIntro(screen);
    for (let i = 0; i < index; i += 1) {
      answerOnScreen(screen, planned[i], true);
      byText(screen, "Davom etish").click();
    }
    answerOnScreen(screen, planned[index], true);
    expect(screen.querySelector(".verdict__note").textContent).toBe("Suv. Urg'u ikkinchi bo'g'inda.");
    expect(document.activeElement).toBe(byText(screen, "Davom etish"));
  });

  test("the progress bar follows the answers", () => {
    const app = open();
    const planned = expectedExercises(app.state, params);
    const screen = mount(renderLesson(app, params));
    skipIntro(screen);
    const bar = screen.querySelector(".lprog");
    expect(bar.getAttribute("aria-valuemax")).toBe(String(planned.length));
    expect(bar.getAttribute("aria-valuenow")).toBe("0");
    answerOnScreen(screen, planned[0], true);
    expect(bar.getAttribute("aria-valuenow")).toBe("1");
  });

  test("closing half-way records nothing", () => {
    const app = open();
    const planned = expectedExercises(app.state, params);
    const screen = mount(renderLesson(app, params));
    skipIntro(screen);
    playAll(screen, planned.slice(0, 3));
    screen.querySelector(".lesson__close").click();
    expect(app.back).toHaveBeenCalled();
    expect(app.setState).not.toHaveBeenCalled();
    expect(app.state.srs).toEqual({});
  });

  test("every item that was answered is recorded: the one answered wrong back in box 1, the others up", () => {
    const app = open();
    const planned = expectedExercises(app.state, params);
    const screen = mount(renderLesson(app, params));
    skipIntro(screen);
    const wrongIndex = planned.findIndex((ex) => ex.itemId !== undefined);
    playAll(screen, planned, [wrongIndex]);
    const wrongId = planned[wrongIndex].itemId;
    expect(app.state.srs[wrongId]).toEqual({ box: 1, due: TODAY });
    const itemIds = new Set(planned.map((ex) => ex.itemId).filter(Boolean));
    expect(new Set(Object.keys(app.state.srs))).toEqual(itemIds);
    for (const id of itemIds) {
      if (id !== wrongId) expect(app.state.srs[id].box).toBe(2);
    }
  });

  test("a letter lesson plays too (letters: sounds and example words)", () => {
    const app = open();
    const letterParams = { levelId: 1, lessonId: "1-2" };
    const planned = expectedExercises(app.state, letterParams);
    const screen = mount(renderLesson(app, letterParams));
    skipIntro(screen);
    playAll(screen, planned);
    expect(app.state.lessons["1-2"]).toEqual({ stars: 3 });
  });
});

describe("Latin letters in a typing exercise", () => {
  const params = { levelId: 1, lessonId: "1-1" };

  /** Plays up to the first `type` exercise and returns the screen, the exercises and its index. */
  function toTypeExercise(app) {
    const planned = expectedExercises(app.state, params);
    const index = planned.findIndex((ex) => ex.type === "type");
    const screen = mount(renderLesson(app, params));
    skipIntro(screen);
    for (let i = 0; i < index; i += 1) {
      answerOnScreen(screen, planned[i], true);
      byText(screen, "Davom etish").click();
    }
    return { screen, planned, index };
  }

  test("'voda' from a physical keyboard shows the hint, is not an error and does not move on", () => {
    const app = open();
    const { screen, planned, index } = toTypeExercise(app);
    for (const key of ["v", "o", "d", "a", "Enter"]) press(key);
    expect(screen.querySelector(".typed__hint").textContent).toBe("Rus harflarida yozing");
    expect(screen.querySelector(".verdict")).toBeNull();
    expect(screen.querySelector(".typed").textContent).toBe("voda");
    expect(screen.textContent).not.toContain(planned[index].answer);
    expect(screen.querySelector(".lprog").getAttribute("aria-valuenow")).toBe(String(index));
  });

  test("after the hint the right answer typed on the screen keyboard counts and leaves no error behind", () => {
    const app = open();
    const { screen, planned, index } = toTypeExercise(app);
    for (const key of ["v", "o", "d", "a", "Enter"]) press(key);
    for (let i = 0; i < 4; i += 1) press("Backspace");
    answerOnScreen(screen, planned[index], true);
    expect(screen.querySelector(".verdict--right")).not.toBeNull();
    byText(screen, "Davom etish").click();
    for (let i = index + 1; i < planned.length; i += 1) {
      answerOnScreen(screen, planned[i], true);
      byText(screen, "Davom etish").click();
    }
    expect(app.state.lessons["1-1"]).toEqual({ stars: 3 });
    expect(app.state.xp).toBe(10 + planned.length);
  });
});

describe("after the lesson", () => {
  const params = { levelId: 1, lessonId: "1-1" };

  test("keys pressed on the end screen or after the last typing answer do nothing and throw nothing", () => {
    const app = open();
    const planned = expectedExercises(app.state, params);
    const screen = mount(renderLesson(app, params));
    skipIntro(screen);
    playAll(screen, planned);
    expect(() => {
      press("Enter");
      press("а");
      press("Backspace");
    }).not.toThrow();
    expect(app.setState).toHaveBeenCalledOnce();
  });

  test("the end screen's button goes back to the map", () => {
    const app = open();
    const planned = expectedExercises(app.state, params);
    const screen = mount(renderLesson(app, params));
    skipIntro(screen);
    playAll(screen, planned);
    byText(screen, "Xaritaga qaytish").click();
    expect(app.back).toHaveBeenCalled();
  });

  test("a double tap on the end screen's button goes back once", () => {
    const app = open();
    const planned = expectedExercises(app.state, params);
    const screen = mount(renderLesson(app, params));
    skipIntro(screen);
    playAll(screen, planned);
    const back = byText(screen, "Xaritaga qaytish");
    back.click();
    back.click();
    expect(app.back).toHaveBeenCalledOnce();
  });

  test("a double tap on Chiqish goes back once", () => {
    const app = open();
    const screen = mount(renderLesson(app, params));
    const close = buttons(screen, ".lesson__close")[0];
    close.click();
    close.click();
    expect(app.back).toHaveBeenCalledOnce();
  });

  test("leaving the lesson leaves no keyboard listener behind", () => {
    const added = [];
    const removed = [];
    const realAdd = document.addEventListener.bind(document);
    const realRemove = document.removeEventListener.bind(document);
    vi.spyOn(document, "addEventListener").mockImplementation((type, fn, options) => {
      if (type === "keydown") added.push(fn);
      realAdd(type, fn, options);
    });
    vi.spyOn(document, "removeEventListener").mockImplementation((type, fn, options) => {
      if (type === "keydown") removed.push(fn);
      realRemove(type, fn, options);
    });
    const app = open();
    const planned = expectedExercises(app.state, params);
    const screen = mount(renderLesson(app, params));
    skipIntro(screen);
    const typeIndex = planned.findIndex((ex) => ex.type === "type");
    for (let i = 0; i < typeIndex; i += 1) {
      answerOnScreen(screen, planned[i], true);
      byText(screen, "Davom etish").click();
    }
    expect(added.length).toBeGreaterThan(0);
    document.body.replaceChildren();
    press("а");
    for (const listener of added) expect(removed).toContain(listener);
  });

  /** Records every keydown listener added to / removed from the document. */
  function trackKeyListeners() {
    const added = [];
    const removed = [];
    const realAdd = document.addEventListener.bind(document);
    const realRemove = document.removeEventListener.bind(document);
    vi.spyOn(document, "addEventListener").mockImplementation((type, fn, options) => {
      if (type === "keydown") added.push(fn);
      realAdd(type, fn, options);
    });
    vi.spyOn(document, "removeEventListener").mockImplementation((type, fn, options) => {
      if (type === "keydown") removed.push(fn);
      realRemove(type, fn, options);
    });
    return { added, removed };
  }

  /** Plays up to (not including) the first typing exercise; returns its position. */
  function playUntilType(screen, planned) {
    const typeIndex = planned.findIndex((ex) => ex.type === "type");
    for (let i = 0; i < typeIndex; i += 1) {
      answerOnScreen(screen, planned[i], true);
      byText(screen, "Davom etish").click();
    }
    return typeIndex;
  }

  test("pressing Chiqish in the middle of a typing exercise stops its listener right away", () => {
    const keys = trackKeyListeners();
    const app = open();
    const planned = expectedExercises(app.state, params);
    const screen = mount(renderLesson(app, params));
    skipIntro(screen);
    playUntilType(screen, planned);
    expect(screen.querySelector(".ex").getAttribute("data-type")).toBe("type");
    expect(keys.added.length).toBeGreaterThan(0);
    buttons(screen, ".lesson__close")[0].click();
    expect(app.back).toHaveBeenCalledOnce();
    for (const listener of keys.added) expect(keys.removed).toContain(listener);
  });

  test("an answered typing exercise has no listener left while the verdict is on screen", () => {
    const keys = trackKeyListeners();
    const app = open();
    const planned = expectedExercises(app.state, params);
    const screen = mount(renderLesson(app, params));
    skipIntro(screen);
    const typeIndex = playUntilType(screen, planned);
    answerOnScreen(screen, planned[typeIndex], true);
    expect(byText(screen, "Davom etish")).toBeDefined();
    for (const listener of keys.added) expect(keys.removed).toContain(listener);
  });
});

describe("a tap right after a new screen appears", () => {
  const params = { levelId: 1, lessonId: "1-1" };
  const wait = (ms) => vi.advanceTimersByTime(ms);

  beforeEach(() => {
    clock.mockRestore();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-21T10:00:00"));
  });

  test("on an intro card: at +100 ms it is ignored, at +350 ms it counts", () => {
    const screen = mount(renderLesson(open(), params));
    const card = screen.querySelector(".intro");
    wait(100);
    byText(screen, "Keyingisi").click();
    expect(screen.querySelector(".intro")).toBe(card);
    wait(250);
    byText(screen, "Keyingisi").click();
    expect(screen.querySelector(".intro")).not.toBe(card);
  });

  test("the guard lasts INPUT_DELAY_MS (300 ms): just inside it is ignored, just outside it counts", () => {
    expect(INPUT_DELAY_MS).toBe(300);
    const screen = mount(renderLesson(open(), params));
    const card = screen.querySelector(".intro");
    wait(INPUT_DELAY_MS - 1);
    byText(screen, "Keyingisi").click();
    expect(screen.querySelector(".intro")).toBe(card);
    wait(1);
    byText(screen, "Keyingisi").click();
    expect(screen.querySelector(".intro")).not.toBe(card);
  });

  /** Opens the lesson and gets past the intro, waiting out the guard before every tap. */
  function openAtFirstExercise(app) {
    const screen = mount(renderLesson(app, params));
    for (let guard = 0; guard < 20 && !screen.querySelector(".ex"); guard += 1) {
      wait(INPUT_DELAY_MS + 50);
      (byText(screen, "Keyingisi") ?? byText(screen, "Boshlash")).click();
    }
    return screen;
  }

  test("on an exercise: an answer at +100 ms is ignored, at +350 ms it counts", () => {
    const app = open();
    const planned = expectedExercises(app.state, params);
    const screen = openAtFirstExercise(app);
    wait(100);
    answerOnScreen(screen, planned[0], true);
    expect(screen.querySelector(".verdict")).toBeNull();
    wait(250);
    answerOnScreen(screen, planned[0], true);
    expect(screen.querySelector(".verdict--right")).not.toBeNull();
  });

  test("a double tap on Davom etish cannot answer the next exercise (no wrong answer, no lost star)", () => {
    const app = open();
    const planned = expectedExercises(app.state, params);
    const screen = openAtFirstExercise(app);
    wait(INPUT_DELAY_MS + 50);
    answerOnScreen(screen, planned[0], true);
    wait(INPUT_DELAY_MS + 50);
    byText(screen, "Davom etish").click();
    expect(screen.querySelector(".ex").getAttribute("data-type")).toBe(planned[1].type);
    wait(80);
    answerOnScreen(screen, planned[1], false);
    expect(screen.querySelector(".verdict")).toBeNull();
    wait(INPUT_DELAY_MS);
    answerOnScreen(screen, planned[1], true);
    expect(screen.querySelector(".verdict--right")).not.toBeNull();
  });

  test("Davom etish itself is ignored for a moment after the verdict appears", () => {
    const app = open();
    const planned = expectedExercises(app.state, params);
    const screen = openAtFirstExercise(app);
    wait(INPUT_DELAY_MS + 50);
    answerOnScreen(screen, planned[0], true);
    const next = byText(screen, "Davom etish");
    wait(100);
    next.click();
    expect(screen.querySelector(".verdict")).not.toBeNull();
    wait(250);
    next.click();
    expect(screen.querySelector(".verdict")).toBeNull();
  });

  test("pressing the same Davom etish twice moves on once", () => {
    const app = open();
    const planned = expectedExercises(app.state, params);
    const screen = openAtFirstExercise(app);
    wait(INPUT_DELAY_MS + 50);
    answerOnScreen(screen, planned[0], true);
    wait(INPUT_DELAY_MS + 50);
    const next = byText(screen, "Davom etish");
    next.click();
    next.click();
    expect(screen.querySelector(".ex").getAttribute("data-type")).toBe(planned[1].type);
    expect(screen.querySelector(".lprog").getAttribute("aria-valuenow")).toBe("1");
  });

  test("Chiqish works at once: leaving is never held back by the guard", () => {
    const app = open();
    const screen = mount(renderLesson(app, params));
    buttons(screen, ".lesson__close")[0].click();
    expect(app.back).toHaveBeenCalledOnce();
  });
});

describe("the verdict panel's button", () => {
  const params = { levelId: 1, lessonId: "1-1" };
  const keydownOn = (target, init) => {
    const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(event);
    return event;
  };

  test("ignores a held-down Enter (repeat), so one long press cannot skip exercises", () => {
    const app = open();
    const planned = expectedExercises(app.state, params);
    const screen = mount(renderLesson(app, params));
    skipIntro(screen);
    answerOnScreen(screen, planned[0], true);
    const next = byText(screen, "Davom etish");
    expect(keydownOn(next, { repeat: true }).defaultPrevented).toBe(true);
    expect(keydownOn(next, { repeat: false }).defaultPrevented).toBe(false);
    next.click();
    expect(screen.querySelector(".verdict")).toBeNull();
  });
});

describe("review", () => {
  const due = (...ids) => stateWith({ srs: Object.fromEntries(ids.map((id) => [id, { box: 1, due: TODAY }])) });

  test("no intro: it starts with the recognition exercises of the due items", () => {
    const app = fakeApp({ state: due("1-voda", "1-dom", "1-kot"), levels: [level] });
    const screen = mount(renderReview(app));
    expect(screen.querySelector(".intro")).toBeNull();
    expect(screen.querySelector(".ex").getAttribute("data-type")).toBe("choice-ru-uz");
    expect(screen.querySelector(".lprog").getAttribute("aria-valuemax")).toBe("3");
  });

  test("finishing adds XP by the lesson rule, gives no stars, and moves the items up in the boxes", () => {
    const app = fakeApp({ state: due("1-voda", "1-dom", "1-kot"), levels: [level] });
    const screen = mount(renderReview(app));
    const exercises = [];
    for (let i = 0; i < 3; i += 1) {
      const ex = screen.querySelector(".ex");
      const options = buttons(ex, ".opt");
      const prompt = ex.querySelector(".ex__prompt").textContent;
      const item = words.find((w) => w.ru === prompt);
      exercises.push(item.id);
      (i === 1 ? options.find((b) => b.textContent !== item.uz) : options.find((b) => b.textContent === item.uz)).click();
      byText(screen, "Davom etish").click();
    }
    expect(app.setState).toHaveBeenCalledOnce();
    expect(app.state.xp).toBe(10 + 2);
    expect(app.state.lessons).toEqual({});
    expect(screen.querySelector(".end__title").textContent).toBe("Takrorlash tugadi!");
    expect(screen.querySelector(".end__stars")).toBeNull();
    expect(app.state.srs[exercises[1]]).toEqual({ box: 1, due: TODAY });
    expect(app.state.srs[exercises[0]].box).toBe(2);
    expect(app.state.srs[exercises[2]].box).toBe(2);
  });

  test("an id that no loaded level has is not played and does not count", () => {
    const app = fakeApp({ state: due("9-gone", "1-voda", "1-dom"), levels: [level] });
    const screen = mount(renderReview(app));
    expect(screen.querySelector(".lprog").getAttribute("aria-valuemax")).toBe("2");
  });
});
